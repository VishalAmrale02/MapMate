-- Restore point for migration 017 (taken 16 Dec 2026 05:15 UTC with pg_get_functiondef from the live database).
-- Running this file puts the six replaced MapMate functions back exactly as they were before 017.
-- 017 only ADDS: mapmate_signin_join, mapmate_admin_user_remove, mapmate_admin_text_setting, mapmate__domains, mapmate__join_code,
-- table mapmate_join_tries, settings rows allowed_domains / join_code / self_join_per_hour, user row dawadi.mayur@vervotech.com.
-- To undo those too (only if asked): set the new users' status to 'removed' and leave the unused extras in place; they do nothing on their own.
-- Role change: before 017 dawadi.pratiksha@vervotech.com had role 'user' (set by Vishal 15 Dec 11:10 UTC).

CREATE OR REPLACE FUNCTION public.mapmate_admin_setting(p_token uuid, p_key text, p_value numeric)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare a mapmate_users;
begin
  a := mapmate__admin(p_token);
  if p_key not in ('daily_limit', 'admin_daily_limit', 'fast_daily_limit', 'queue_limit', 'per_user_running', 'wait_start_min', 'wait_done_min', 'session_days', 'max_hotels', 'trust_users', 'trust_ratio') then raise exception 'unknown setting'; end if;
  if p_value < 0 or p_value > 1000 or (p_key = 'max_hotels' and (p_value < 2 or p_value > 4)) or (p_key in ('trust_users', 'per_user_running', 'session_days') and p_value < 1) then raise exception 'MAPMATE_RANGE: value out of range'; end if;
  update mapmate_settings set value = to_jsonb(p_value), updated_by = a.email, updated_at = now() where key = p_key;
end $function$;

CREATE OR REPLACE FUNCTION public.mapmate_admin_users(p_token uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare a mapmate_users;
begin
  a := mapmate__admin(p_token);
  return coalesce((select jsonb_agg(to_jsonb(u) || jsonb_build_object(
      'compares', (select count(*) from mapmate_compares c where c.email = u.email and c.deleted_at is null),
      'today', (select count(*) from mapmate_compares c where c.email = u.email and c.kind = 'audit' and c.created_at >= mapmate__today_ist()),
      'sessions', (select count(*) from mapmate_sessions s where s.email = u.email and s.ended_at is null and s.expires_at > now()),
      'has_password', exists (select 1 from mapmate_secrets x where x.email = u.email and x.pw_hash is not null),
      'app_code', coalesce((select x.totp_on from mapmate_secrets x where x.email = u.email), false),
      'locked', exists (select 1 from mapmate_secrets x where x.email = u.email and x.locked_until > now()),
      'link_until', (select max(l.expires_at) from mapmate_links l where l.email = u.email and l.kind in ('invite', 'reset') and l.used_at is null and l.expires_at > now()),
      'needs_pw', mapmate__needs_pw(u.role))
    order by u.role, u.name nulls last, u.email) from mapmate_users u where u.status <> 'removed'), '[]');
end $function$;

CREATE OR REPLACE FUNCTION public.mapmate_code_login(p_email text, p_code text, p_password text DEFAULT NULL::text, p_ua text DEFAULT NULL::text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare e text := lower(trim(coalesce(p_email, ''))); u mapmate_users; s mapmate_secrets; bad boolean := false;
begin
  select * into u from mapmate_users where email = e;
  select * into s from mapmate_secrets where email = e;
  if s.email is not null and s.locked_until > now() then return jsonb_build_object('status', 'locked', 'until', s.locked_until); end if;
  if u.email is null or u.status <> 'active' or s.email is null or not s.totp_on then return jsonb_build_object('status', 'not_set_up'); end if;
  if mapmate__needs_pw(u.role) and coalesce(p_password, '') = '' then return jsonb_build_object('status', 'password_required'); end if;
  if mapmate__needs_pw(u.role) and (s.pw_hash is null or extensions.crypt(p_password, s.pw_hash) <> s.pw_hash) then bad := true; end if;
  if not bad and mapmate__totp_check(e, p_code, false) is null then bad := true; end if;
  if bad then
    update mapmate_secrets set failed = failed + 1, locked_until = case when failed + 1 >= 5 then now() + interval '15 minutes' else locked_until end where email = e;
    update mapmate_secrets set failed = 0 where email = e and failed >= 5;
    return jsonb_build_object('status', 'wrong', 'admin', mapmate__needs_pw(u.role));
  end if;
  update mapmate_secrets set failed = 0, locked_until = null where email = e;
  return mapmate__session(e, p_ua);
end $function$;

CREATE OR REPLACE FUNCTION public.mapmate_me(p_token uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION public.mapmate_setup_password(p_pwset text, p_password text, p_name text DEFAULT NULL::text, p_ua text DEFAULT NULL::text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare l mapmate_links; u mapmate_users; prob text;
begin
  select * into l from mapmate_links where token_hash = mapmate__sha(coalesce(p_pwset, '')) and kind = 'pwset' for update;
  if l.token_hash is null or l.used_at is not null or l.expires_at <= now() then return jsonb_build_object('status', 'expired'); end if;
  select * into u from mapmate_users where email = l.email;
  if u.status <> 'active' then return jsonb_build_object('status', u.status); end if;
  if nullif(trim(p_name), '') is not null and coalesce(u.name, '') = '' then update mapmate_users set name = left(trim(p_name), 80) where email = u.email returning * into u; end if;
  prob := mapmate__pw_problem(p_password, u.email, u.name); if prob is not null then return jsonb_build_object('status', prob); end if;
  update mapmate_secrets set pw_hash = extensions.crypt(p_password, extensions.gen_salt('bf', 12)), pw_set_at = now(), failed = 0, locked_until = null, updated_at = now() where email = u.email;
  update mapmate_links set used_at = now() where token_hash = l.token_hash;
  update mapmate_links set used_at = now() where email = u.email and kind in ('invite', 'reset') and used_at is null;
  update mapmate_sessions set ended_at = now(), ended_by = 'new sign-in setup' where email = u.email and ended_at is null;
  insert into mapmate_notifications(kind, data) values ('first_setup', jsonb_build_object('email', u.email, 'name', u.name, 'role', u.role, 'ua', left(coalesce(p_ua, ''), 300)));
  return mapmate__session(u.email, p_ua);
end $function$;

CREATE OR REPLACE FUNCTION public.mapmate_signin_start(p_email text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare e text := lower(trim(coalesce(p_email, ''))); u mapmate_users; s mapmate_secrets; r jsonb;
begin
  select * into u from mapmate_users where email = e;
  if u.email is null or u.status = 'removed' then return jsonb_build_object('status', 'not_added'); end if;
  if u.status <> 'active' then return jsonb_build_object('status', u.status); end if;
  select * into s from mapmate_secrets where email = e;
  if s.email is not null and s.locked_until > now() then return jsonb_build_object('status', 'locked', 'until', s.locked_until); end if;
  if coalesce(s.totp_on, false) and s.pw_hash is not null then return jsonb_build_object('status', 'signin', 'email', e); end if;
  if coalesce(s.totp_on, false) then return jsonb_build_object('status', 'need_password', 'email', e); end if;
  if (select count(*) from mapmate_links where email = e and kind = 'mfa' and created_at > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('status', 'too_many');
  end if;
  insert into mapmate_secrets(email) values (e) on conflict (email) do nothing;
  update mapmate_secrets set totp_secret = null, totp_on = false, totp_last = null where email = e;
  r := mapmate__mfa_setup(e);
  update mapmate_links set created_by = 'first-time setup' where token_hash = mapmate__sha(r ->> 'setup_token');
  return r || jsonb_build_object('status', 'setup', 'name', u.name, 'role', u.role);
end $function$;
