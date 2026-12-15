-- MapMate 012: Fast check (about 30 s, in the browser) saved in history without using the daily full-audit limit.
-- Only mapmate_* objects: one new setting row, one new function, mapmate_me replaced (adds two fields). No audit table is touched.
insert into mapmate_settings(key, value) values ('fast_daily_limit', '200'::jsonb) on conflict (key) do nothing;

create or replace function public.mapmate_fast_start(p_token uuid, p_mode text, p_hotels jsonb, p_raw jsonb, p_pairs jsonb, p_force boolean)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare u mapmate_users; keys text[]; prev jsonb := '[]'; pp jsonb; fk text; pr mapmate_pairs; v_id uuid := gen_random_uuid();
  all_found boolean := true; srch text; maxh int; used int; lim int;
begin
  u := mapmate__me(p_token);
  if p_mode not in ('dup', 'rej') then raise exception 'bad mode'; end if;
  maxh := mapmate__setting('max_hotels', 4);
  if jsonb_array_length(p_hotels) < 2 or jsonb_array_length(p_hotels) > maxh then raise exception 'MAPMATE_HOTELS: 2 to % hotels', maxh; end if;
  select array_agg(x ->> 'key' order by o) into keys from jsonb_array_elements(p_pairs) with ordinality t(x, o);
  srch := lower((select string_agg(coalesce(h ->> 'HotelName', '') || ' ' || coalesce(h ->> 'CityName', ''), ' | ') from jsonb_array_elements(p_hotels) h));
  for pp in select x from jsonb_array_elements(p_pairs) x loop
    fk := mapmate__find_pair(pp);
    if fk is null then all_found := false; prev := prev || 'null'::jsonb;
    else
      select * into pr from mapmate_pairs where pair_key = fk;
      prev := prev || jsonb_build_array(pr.last_result || jsonb_build_object('pair_key', fk, 'state', mapmate__pair_state(fk)));
    end if;
  end loop;
  if all_found and not coalesce(p_force, false) then   -- compared before: the saved result at once (same as a full-audit Compare)
    insert into mapmate_compares(id, email, name, mode, hotels, raw, pair_keys, pairs, kind, status, reason, verdicts, result, previous, finished_at, search)
    values (v_id, u.email, u.name, p_mode, p_hotels, p_raw, keys, p_pairs, 'reused', 'reused', 'Compared before: saved result shown, no new research',
      (select jsonb_agg(jsonb_build_object('pair', o - 1, 'verdict', x ->> 'verdict', 'confidence', x ->> 'confidence', 'source', 'saved')) from jsonb_array_elements(prev) with ordinality t(x, o)),
      null, prev, now(), srch);
    return jsonb_build_object('ok', true, 'reused', true, 'compare', (select to_jsonb(c) from mapmate_compares c where c.id = v_id));
  end if;
  select count(*) into used from mapmate_compares where email = u.email and kind = 'free' and reason = 'fast' and created_at >= mapmate__today_ist();
  lim := mapmate__setting('fast_daily_limit', 200);
  if used >= lim then raise exception 'MAPMATE_FAST_LIMIT: % fast checks per day', lim; end if;
  insert into mapmate_compares(id, email, name, mode, hotels, raw, pair_keys, pairs, kind, status, reason, previous, search, started_at)
  values (v_id, u.email, u.name, p_mode, p_hotels, p_raw, keys, p_pairs, 'free', 'free', 'fast',
    case when exists (select 1 from jsonb_array_elements(prev) x where x <> 'null'::jsonb) then prev end, srch, now());
  return jsonb_build_object('ok', true, 'compare_id', v_id, 'fast_used_today', used + 1, 'fast_limit', lim, 'previous', prev);
end $$;
revoke all on function public.mapmate_fast_start(uuid, text, jsonb, jsonb, jsonb, boolean) from public;
grant execute on function public.mapmate_fast_start(uuid, text, jsonb, jsonb, jsonb, boolean) to anon, authenticated;

create or replace function public.mapmate_me(p_token uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users; used int; lim int; fused int;
begin
  u := mapmate__me(p_token);
  select count(*) into used from mapmate_compares where email = u.email and kind = 'audit' and created_at >= mapmate__today_ist();
  select count(*) into fused from mapmate_compares where email = u.email and kind = 'free' and reason = 'fast' and created_at >= mapmate__today_ist();
  lim := case when u.role = 'admin' then mapmate__setting('admin_daily_limit', 30) else mapmate__setting('daily_limit', 10) end;
  return jsonb_build_object('email', u.email, 'name', u.name, 'role', u.role, 'used_today', used, 'daily_limit', lim,
    'fast_used_today', fused, 'fast_limit', mapmate__setting('fast_daily_limit', 200),
    'settings', (select jsonb_object_agg(key, value) from mapmate_settings),
    'unseen', case when u.role = 'admin' then (select count(*) from mapmate_notifications where not (u.email = any(seen_by))) else 0 end);
end $$;

-- admins can change the fast-check limit on the Settings page
create or replace function public.mapmate_admin_setting(p_token uuid, p_key text, p_value numeric)
returns void language plpgsql security definer set search_path to 'public' as $$
declare a mapmate_users;
begin
  a := mapmate__admin(p_token);
  if p_key not in ('daily_limit', 'admin_daily_limit', 'fast_daily_limit', 'queue_limit', 'per_user_running', 'wait_start_min', 'wait_done_min', 'session_days', 'max_hotels', 'trust_users', 'trust_ratio') then raise exception 'unknown setting'; end if;
  if p_value < 0 or p_value > 1000 or (p_key = 'max_hotels' and (p_value < 2 or p_value > 4)) or (p_key in ('trust_users', 'per_user_running', 'session_days') and p_value < 1) then raise exception 'MAPMATE_RANGE: value out of range'; end if;
  update mapmate_settings set value = to_jsonb(p_value), updated_by = a.email, updated_at = now() where key = p_key;
end $$;
