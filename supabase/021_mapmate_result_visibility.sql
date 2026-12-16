-- 021: admin switch "Show the result to users" (default OFF = hidden), enforced in the database.
-- MapMate objects only. No DROP, no DELETE, no TRUNCATE; the only UPDATE has a WHERE.
-- Restore: every function this changes is first saved word for word in mapmate_fn_backup (tag '021');
-- running those saved definitions puts everything back exactly.

-- 1. backup table + the current definitions
create table if not exists mapmate_fn_backup (tag text not null, fn text not null, def text not null, saved_at timestamptz not null default now(), primary key (tag, fn));
alter table mapmate_fn_backup enable row level security;
revoke all on mapmate_fn_backup from public, anon, authenticated;
insert into mapmate_fn_backup(tag, fn, def)
select '021', p.oid::regprocedure::text, pg_get_functiondef(p.oid) from pg_proc p
where p.oid::regprocedure::text in ('mapmate_get(uuid,uuid)', 'mapmate_finish(uuid,uuid)', 'mapmate_fast_start(uuid,text,jsonb,jsonb,jsonb,boolean)',
  'mapmate_start(uuid,text,jsonb,jsonb,jsonb,boolean,uuid)', 'mapmate_history(uuid,text,boolean,boolean,integer)', 'mapmate_states(uuid,text[])',
  'mapmate_ai_audit_for(uuid,text)', 'mapmate_ai_list(uuid,text[],boolean,boolean)', 'mapmate_corrections_for(uuid,text[],boolean)', 'mapmate_admin_setting(uuid,text,numeric)')
on conflict (tag, fn) do nothing;

-- 2. the setting (0 = hidden from normal users, the default; 1 = shown). Admins always see results.
insert into mapmate_settings(key, value) values ('show_result_to_users', '0') on conflict (key) do nothing;

-- 3. exact copies of the 9 user functions under new internal names (mapmate__raw_...), callable only inside the database
do $$
declare f text; d text;
begin
  foreach f in array array['mapmate_get', 'mapmate_finish', 'mapmate_fast_start', 'mapmate_start', 'mapmate_history', 'mapmate_states', 'mapmate_ai_audit_for', 'mapmate_ai_list', 'mapmate_corrections_for'] loop
    select def into d from mapmate_fn_backup where tag = '021' and fn like f || '(%';
    execute replace(d, 'FUNCTION public.' || f || '(', 'FUNCTION public.' || replace(f, 'mapmate_', 'mapmate__raw_') || '(');
  end loop;
end $$;
revoke execute on function mapmate__raw_get(uuid, uuid), mapmate__raw_finish(uuid, uuid), mapmate__raw_fast_start(uuid, text, jsonb, jsonb, jsonb, boolean),
  mapmate__raw_start(uuid, text, jsonb, jsonb, jsonb, boolean, uuid), mapmate__raw_history(uuid, text, boolean, boolean, integer), mapmate__raw_states(uuid, text[]),
  mapmate__raw_ai_audit_for(uuid, text), mapmate__raw_ai_list(uuid, text[], boolean, boolean), mapmate__raw_corrections_for(uuid, text[], boolean) from public, anon, authenticated;

-- 4. helpers
create or replace function mapmate__sees_result(u mapmate_users) returns boolean language sql stable security definer set search_path to 'public' as $$
  select u.role = 'admin' or mapmate__setting('show_result_to_users', 0) = 1 $$;
create or replace function mapmate__hide_result(c jsonb) returns jsonb language sql immutable as $$
  select case when c is null or jsonb_typeof(c) <> 'object' then c
    else (c - array['verdicts', 'result', 'free_result', 'previous', 'states', 'extra', 'job']) || jsonb_build_object('result_hidden', true) end $$;
revoke execute on function mapmate__sees_result(mapmate_users), mapmate__hide_result(jsonb) from public, anon, authenticated;

-- 5. the same function names the page calls, now removing every result for normal users while the switch is OFF
create or replace function mapmate_get(p_token uuid, p_compare uuid) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users := mapmate__me(p_token); r jsonb := mapmate__raw_get(p_token, p_compare);
begin return case when mapmate__sees_result(u) then r else mapmate__hide_result(r) end; end $$;

create or replace function mapmate_finish(p_token uuid, p_compare uuid) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users := mapmate__me(p_token); r jsonb := mapmate__raw_finish(p_token, p_compare);
begin return case when mapmate__sees_result(u) then r else mapmate__hide_result(r) end; end $$;

create or replace function mapmate_fast_start(p_token uuid, p_mode text, p_hotels jsonb, p_raw jsonb, p_pairs jsonb, p_force boolean) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users := mapmate__me(p_token); r jsonb;
begin
  -- hidden: never reuse a saved result (it would show it); the Compare is only recorded for History
  r := mapmate__raw_fast_start(p_token, p_mode, p_hotels, p_raw, p_pairs, case when mapmate__sees_result(u) then p_force else true end);
  if mapmate__sees_result(u) then return r; end if;
  return (r - 'previous') || jsonb_build_object('result_hidden', true);
end $$;

create or replace function mapmate_start(p_token uuid, p_mode text, p_hotels jsonb, p_raw jsonb, p_pairs jsonb, p_force boolean, p_previous_of uuid) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users := mapmate__me(p_token); r jsonb := mapmate__raw_start(p_token, p_mode, p_hotels, p_raw, p_pairs, p_force, p_previous_of);
begin
  if mapmate__sees_result(u) then return r; end if;
  return (r - 'previous') || case when r ? 'compare' then jsonb_build_object('compare', mapmate__hide_result(r -> 'compare')) else '{}' end || jsonb_build_object('result_hidden', true);
end $$;

create or replace function mapmate_history(p_token uuid, p_q text, p_hidden boolean, p_all boolean, p_limit integer) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users := mapmate__me(p_token); r jsonb := mapmate__raw_history(p_token, p_q, p_hidden, p_all, p_limit);
begin
  if mapmate__sees_result(u) then return r; end if;
  return coalesce((select jsonb_agg(mapmate__hide_result(x) order by o) from jsonb_array_elements(r) with ordinality t(x, o)), '[]');
end $$;

create or replace function mapmate_states(p_token uuid, p_keys text[]) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users := mapmate__me(p_token);
begin return case when mapmate__sees_result(u) then mapmate__raw_states(p_token, p_keys) else '[]'::jsonb end; end $$;

create or replace function mapmate_ai_audit_for(p_token uuid, p_key text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users := mapmate__me(p_token);
begin return case when mapmate__sees_result(u) then mapmate__raw_ai_audit_for(p_token, p_key) else null end; end $$;

create or replace function mapmate_ai_list(p_token uuid, p_keys text[] default null, p_all boolean default false, p_hidden boolean default false) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users := mapmate__me(p_token); r jsonb := mapmate__raw_ai_list(p_token, p_keys, p_all, p_hidden);
begin
  if mapmate__sees_result(u) then return r; end if;
  -- the person's own AI answers stay; MapMate's audit verdict next to them is removed
  return coalesce((select jsonb_agg((x - 'audit_verdict') order by o) from jsonb_array_elements(r) with ordinality t(x, o)), '[]');
end $$;

create or replace function mapmate_corrections_for(p_token uuid, p_keys text[], p_all boolean) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users := mapmate__me(p_token);
begin return case when mapmate__sees_result(u) then mapmate__raw_corrections_for(p_token, p_keys, p_all) else '[]'::jsonb end; end $$;

-- 6. admins can flip it in Settings (same function as before, one more allowed key)
create or replace function mapmate_admin_setting(p_token uuid, p_key text, p_value numeric)
returns void language plpgsql security definer set search_path to 'public' as $$
declare a mapmate_users;
begin
  a := mapmate__admin(p_token);
  if p_key not in ('daily_limit', 'admin_daily_limit', 'fast_daily_limit', 'queue_limit', 'per_user_running', 'wait_start_min', 'wait_done_min', 'session_days', 'max_hotels', 'trust_users', 'trust_ratio', 'self_join_per_hour',
                   'compare_parallel', 'search_per_compare', 'search_daily_google', 'search_daily_tavily', 'search_daily_exa', 'claude_connector', 'show_result_to_users') then raise exception 'unknown setting'; end if;
  if p_value < 0 or p_value > 1000 or (p_key = 'max_hotels' and (p_value < 2 or p_value > 4)) or (p_key in ('trust_users', 'per_user_running', 'session_days', 'compare_parallel') and p_value < 1)
     or (p_key in ('claude_connector', 'show_result_to_users') and p_value not in (0, 1)) then raise exception 'MAPMATE_RANGE: value out of range'; end if;
  update mapmate_settings set value = to_jsonb(p_value), updated_by = a.email, updated_at = now() where key = p_key;
end $$;
