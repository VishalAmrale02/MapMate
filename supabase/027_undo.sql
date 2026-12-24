-- Undo for 027: puts back the 3 functions exactly as they were (017 and 022) and closes the 2 new ones.
-- The new column and the default_theme setting stay: nothing reads them any more and they do no harm.
create or replace function public.mapmate_admin_text_setting(p_token uuid, p_key text, p_value text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a mapmate_users; v text := btrim(coalesce(p_value, '')); arr jsonb;
begin
  a := mapmate__admin(p_token);
  if p_key = 'allowed_domains' then
    select coalesce(jsonb_agg(distinct d), '[]') into arr from (select lower(btrim(x)) d from regexp_split_to_table(v, '[,;\s]+') x where btrim(x) <> '') t;
    if jsonb_array_length(arr) = 0 then raise exception 'MAPMATE_RANGE: give at least one domain, for example vervotech.com'; end if;
    if exists (select 1 from jsonb_array_elements_text(arr) d where d !~ '^[a-z0-9-]+(\.[a-z0-9-]+)+$') then raise exception 'MAPMATE_RANGE: a domain looks wrong (write it like vervotech.com)'; end if;
    update mapmate_settings set value = arr, updated_by = a.email, updated_at = now() where key = p_key;
  elsif p_key = 'join_code' then
    if v <> '' and (length(v) < 6 or length(v) > 40) then raise exception 'MAPMATE_RANGE: the join code must be 6 to 40 characters (or empty to switch it off)'; end if;
    update mapmate_settings set value = to_jsonb(v), updated_by = a.email, updated_at = now() where key = p_key;
  else raise exception 'unknown setting'; end if;
  return jsonb_build_object('status', 'ok');
end $$;

create or replace function public.mapmate_prefs(p_token uuid) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users := mapmate__me(p_token);
begin return coalesce((select jsonb_build_object('compare_ai', compare_ai) from mapmate_user_prefs where email = u.email), '{}'); end $$;
create or replace function public.mapmate_pref_set(p_token uuid, p_key text, p_value text) returns void language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users := mapmate__me(p_token);
begin
  if p_key <> 'compare_ai' or p_value not in ('ChatGPT', 'Claude', 'Gemini', 'Duck.ai') then raise exception 'MAPMATE_RANGE: unknown choice'; end if;
  insert into mapmate_user_prefs(email, compare_ai) values (u.email, p_value)
  on conflict (email) do update set compare_ai = excluded.compare_ai, updated_at = now();
end $$;
revoke execute on function public.mapmate_default_theme() from public, anon, authenticated;
