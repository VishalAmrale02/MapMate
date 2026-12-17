-- 022: remember each person's Compare AI, keep pasted AI answers hidden from users while results are hidden, allow up to 10 hotels.
-- MapMate objects only. Every UPDATE has a WHERE.
-- Backup: every function this changes is first saved word for word in mapmate_fn_backup (tag '022'); max_hotels was 4.

-- 1. backups
insert into mapmate_fn_backup(tag, fn, def)
select '022', p.oid::regprocedure::text, pg_get_functiondef(p.oid) from pg_proc p
where p.oid::regprocedure::text in ('mapmate_ai_save(uuid,text,jsonb,text,text,text,text,text,jsonb)', 'mapmate_ai_list(uuid,text[],boolean,boolean)', 'mapmate_admin_setting(uuid,text,numeric)')
on conflict (tag, fn) do nothing;

-- 2. the person's Compare AI (ChatGPT by default), remembered on every device
create table if not exists mapmate_user_prefs (email text primary key, compare_ai text, updated_at timestamptz not null default now());
alter table mapmate_user_prefs enable row level security;
revoke all on mapmate_user_prefs from public, anon, authenticated;
create or replace function mapmate_prefs(p_token uuid) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users := mapmate__me(p_token);
begin return coalesce((select jsonb_build_object('compare_ai', compare_ai) from mapmate_user_prefs where email = u.email), '{}'); end $$;
create or replace function mapmate_pref_set(p_token uuid, p_key text, p_value text) returns void language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users := mapmate__me(p_token);
begin
  if p_key <> 'compare_ai' or p_value not in ('ChatGPT', 'Claude', 'Gemini', 'Duck.ai') then raise exception 'MAPMATE_RANGE: unknown choice'; end if;
  insert into mapmate_user_prefs(email, compare_ai) values (u.email, p_value)
  on conflict (email) do update set compare_ai = excluded.compare_ai, updated_at = now();
end $$;

-- 3. pasted AI answers: while results are hidden, a normal user gets no verdict back (021 still returned the audit verdict on save
--    and the person's own checked answers in the list); admins see everything, every user's answers in All history
do $$
declare d text;
begin
  select def into d from mapmate_fn_backup where tag = '022' and fn like 'mapmate_ai_save(%';
  execute replace(d, 'FUNCTION public.mapmate_ai_save(', 'FUNCTION public.mapmate__raw_ai_save(');
end $$;
revoke execute on function mapmate__raw_ai_save(uuid, text, jsonb, text, text, text, text, text, jsonb) from public, anon, authenticated;
create or replace function mapmate_ai_save(p_token uuid, p_pair_key text, p_names jsonb, p_ai text, p_verdict text, p_confidence text, p_manual text, p_answer text, p_parsed jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users := mapmate__me(p_token); r jsonb := mapmate__raw_ai_save(p_token, p_pair_key, p_names, p_ai, p_verdict, p_confidence, p_manual, p_answer, p_parsed);
begin return case when mapmate__sees_result(u) then r else (r - 'audit') || jsonb_build_object('result_hidden', true) end; end $$;

create or replace function mapmate_ai_list(p_token uuid, p_keys text[] default null, p_all boolean default false, p_hidden boolean default false) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users := mapmate__me(p_token); r jsonb := mapmate__raw_ai_list(p_token, p_keys, p_all, p_hidden);
begin
  if mapmate__sees_result(u) then return r; end if;
  return coalesce((select jsonb_agg((x - array['audit_verdict', 'verdict', 'confidence', 'manual', 'answer', 'parsed']) || jsonb_build_object('result_hidden', true) order by o)
    from jsonb_array_elements(r) with ordinality t(x, o)), '[]');
end $$;

-- 4. up to 10 hotels in one Compare (was 2 to 4)
create or replace function mapmate_admin_setting(p_token uuid, p_key text, p_value numeric)
returns void language plpgsql security definer set search_path to 'public' as $$
declare a mapmate_users;
begin
  a := mapmate__admin(p_token);
  if p_key not in ('daily_limit', 'admin_daily_limit', 'fast_daily_limit', 'queue_limit', 'per_user_running', 'wait_start_min', 'wait_done_min', 'session_days', 'max_hotels', 'trust_users', 'trust_ratio', 'self_join_per_hour',
                   'compare_parallel', 'search_per_compare', 'search_daily_google', 'search_daily_tavily', 'search_daily_exa', 'claude_connector', 'show_result_to_users') then raise exception 'unknown setting'; end if;
  if p_value < 0 or p_value > 1000 or (p_key = 'max_hotels' and (p_value < 2 or p_value > 10)) or (p_key in ('trust_users', 'per_user_running', 'session_days', 'compare_parallel') and p_value < 1)
     or (p_key in ('claude_connector', 'show_result_to_users') and p_value not in (0, 1)) then raise exception 'MAPMATE_RANGE: value out of range'; end if;
  update mapmate_settings set value = to_jsonb(p_value), updated_by = a.email, updated_at = now() where key = p_key;
end $$;
update mapmate_settings set value = '10', updated_at = now() where key = 'max_hotels';
