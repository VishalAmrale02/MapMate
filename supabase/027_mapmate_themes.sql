-- MapMate 027 (24 Dec 2026): remember each person's theme on every browser, and a team theme set by admins.
-- MapMate objects only. No DROP, DELETE or TRUNCATE. No existing row changes. Nobody is signed out.
-- Adds one empty column and one setting; replaces 3 functions (their other behaviour is word for word the same);
-- adds 1 small read-only function for the sign-in page. Undo: 027_undo.sql.

-- 1. the person's own theme (empty = never chosen, 'team' = chose to follow the team theme)
alter table public.mapmate_user_prefs add column if not exists theme text;

-- 2. the team theme: today's look, so nothing changes until an admin changes it
insert into public.mapmate_settings(key, value) values ('default_theme', '"indigo"') on conflict (key) do nothing;

-- 3. the list of themes, in one place
create or replace function public.mapmate__theme_ok(p text) returns boolean language sql immutable set search_path = public as $$
  select coalesce(p in ('indigo', 'clean', 'ocean', 'sunny', 'plum', 'dark'), false) $$;
revoke execute on function public.mapmate__theme_ok(text) from public, anon, authenticated;

-- 4. read and save the person's choices (022, plus the theme)
create or replace function public.mapmate_prefs(p_token uuid) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users := mapmate__me(p_token);
begin return coalesce((select jsonb_build_object('compare_ai', compare_ai, 'theme', theme) from mapmate_user_prefs where email = u.email), jsonb_build_object('theme', null)); end $$;

create or replace function public.mapmate_pref_set(p_token uuid, p_key text, p_value text) returns void language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users := mapmate__me(p_token);
begin
  if p_key = 'theme' then
    if p_value is distinct from 'team' and not mapmate__theme_ok(p_value) then raise exception 'MAPMATE_RANGE: unknown theme'; end if;
    insert into mapmate_user_prefs(email, theme) values (u.email, p_value)
    on conflict (email) do update set theme = excluded.theme, updated_at = now();
    return;
  end if;
  if p_key <> 'compare_ai' or p_value not in ('ChatGPT', 'Claude', 'Gemini', 'Duck.ai') then raise exception 'MAPMATE_RANGE: unknown choice'; end if;
  insert into mapmate_user_prefs(email, compare_ai) values (u.email, p_value)
  on conflict (email) do update set compare_ai = excluded.compare_ai, updated_at = now();
end $$;

-- 5. admins set the team theme (017, plus default_theme)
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
  elsif p_key = 'default_theme' then
    if not mapmate__theme_ok(v) then raise exception 'MAPMATE_RANGE: unknown theme'; end if;
    update mapmate_settings set value = to_jsonb(v), updated_by = a.email, updated_at = now() where key = p_key;
  else raise exception 'unknown setting'; end if;
  return jsonb_build_object('status', 'ok');
end $$;

-- 6. the sign-in page may read the team theme (only its name; nothing else is shown to people who are not signed in)
create or replace function public.mapmate_default_theme() returns text language sql stable security definer set search_path = public as $$
  select coalesce((select value #>> '{}' from mapmate_settings where key = 'default_theme'), 'indigo') $$;
grant execute on function public.mapmate_default_theme() to anon, authenticated;
