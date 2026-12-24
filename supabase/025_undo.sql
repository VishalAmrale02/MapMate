-- Undo for 025: puts back the functions as they were on 24 Dec 2026 09:55 UTC. The new tables and column stay (unused, no data lost).
-- First-time QR codes open at that moment must be started again.
CREATE OR REPLACE FUNCTION public.mapmate__session(p_email text, p_ua text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u mapmate_users; t uuid;
begin
  update mapmate_users set last_login = now() where email = p_email returning * into u;
  insert into mapmate_sessions(email, expires_at, user_agent)
    values (p_email, now() + make_interval(days => mapmate__setting('session_days', 90)::int), left(p_ua, 300)) returning token into t;
  return jsonb_build_object('status', 'ok', 'token', t, 'email', u.email, 'name', u.name, 'role', u.role);
end $function$
;

CREATE OR REPLACE FUNCTION public.mapmate_admin_reset(p_token uuid, p_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a mapmate_users; e text := lower(trim(coalesce(p_email, '')));
begin
  a := mapmate__admin(p_token);
  if e = a.email then raise exception 'MAPMATE_SELF: ask another admin to reset your sign-in'; end if;
  if not exists (select 1 from mapmate_users where email = e) then raise exception 'MAPMATE_NOT_FOUND'; end if;
  update mapmate_secrets set pw_hash = null, totp_secret = null, totp_on = false, totp_last = null, failed = 0, locked_until = null, updated_at = now() where email = e;
  update mapmate_links set used_at = now() where email = e and used_at is null;
  update mapmate_sessions set ended_at = now(), ended_by = 'sign-in reset by ' || a.email where email = e and ended_at is null;
  update mapmate_notifications set seen_by = array_append(seen_by, a.email) where kind in ('reset_request', 'first_setup') and data ->> 'email' = e and not (a.email = any(seen_by));
  return jsonb_build_object('status', 'ok');
end $function$
;

CREATE OR REPLACE FUNCTION public.mapmate_admin_reset_code(p_token uuid, p_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a mapmate_users; e text := lower(trim(coalesce(p_email, ''))); c text := ''; b bytea := extensions.gen_random_bytes(8); i int; ex timestamptz := now() + interval '24 hours';
begin
  a := mapmate__admin(p_token);
  if e = a.email then raise exception 'MAPMATE_SELF: ask another admin for your reset code'; end if;
  if not exists (select 1 from mapmate_users where email = e and status = 'active') then raise exception 'MAPMATE_NOT_ACTIVE: add or unblock this user first'; end if;
  if not exists (select 1 from mapmate_secrets where email = e and totp_on and pw_hash is not null) then raise exception 'MAPMATE_NOT_SET_UP: this person is not set up yet, they only need to press Proceed on the sign-in page'; end if;
  for i in 0 .. 7 loop c := c || substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', (get_byte(b, i) & 31) + 1, 1); end loop;
  update mapmate_resets set used_at = now() where email = e and used_at is null;   -- only the newest code works
  insert into mapmate_resets(token_hash, email, kind, created_by, expires_at) values (mapmate__sha(e || ':' || c), e, 'approval', a.email, ex);
  update mapmate_secrets set failed = 0, locked_until = null where email = e;
  update mapmate_notifications set seen_by = array_append(seen_by, a.email) where kind = 'reset_request' and data ->> 'email' = e and not (a.email = any(seen_by));
  return jsonb_build_object('status', 'ok', 'code', substr(c, 1, 4) || '-' || substr(c, 5, 4), 'expires_at', ex, 'email', e);
end $function$
;

CREATE OR REPLACE FUNCTION public.mapmate_admin_users(p_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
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
      'needs_pw', true, 'self', coalesce(u.created_by, '') = 'self-setup', 'is_new', u.created_at > now() - interval '7 days')
    order by u.role, u.created_at desc) from mapmate_users u where u.status <> 'removed'), '[]');
end $function$
;

CREATE OR REPLACE FUNCTION public.mapmate_change_password(p_token uuid, p_old text, p_new text, p_code text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u mapmate_users; s mapmate_secrets; prob text;
begin
  u := mapmate__me(p_token);
  select * into s from mapmate_secrets where email = u.email;
  if s.email is not null and s.locked_until > now() then return jsonb_build_object('status', 'locked', 'until', s.locked_until); end if;
  if s.pw_hash is null or extensions.crypt(coalesce(p_old, ''), s.pw_hash) <> s.pw_hash
     or (s.totp_on and mapmate__totp_check(u.email, p_code, false) is null) then
    if s.email is not null then
      update mapmate_secrets set failed = failed + 1, locked_until = case when failed + 1 >= 5 then now() + interval '15 minutes' else locked_until end where email = u.email;
      update mapmate_secrets set failed = 0 where email = u.email and failed >= 5;
    end if;
    return jsonb_build_object('status', 'wrong');
  end if;
  prob := mapmate__pw_problem(p_new, u.email, u.name); if prob is not null then return jsonb_build_object('status', prob); end if;
  update mapmate_secrets set pw_hash = extensions.crypt(p_new, extensions.gen_salt('bf', 12)), pw_set_at = now(), failed = 0, locked_until = null, updated_at = now() where email = u.email;
  update mapmate_sessions set ended_at = now(), ended_by = 'password changed' where email = u.email and ended_at is null and token <> p_token;   -- other devices sign out
  return jsonb_build_object('status', 'ok');
end $function$
;

CREATE OR REPLACE FUNCTION public.mapmate_code_login(p_email text, p_code text, p_password text DEFAULT NULL::text, p_ua text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e text := lower(trim(coalesce(p_email, ''))); u mapmate_users; s mapmate_secrets; bad boolean := false;
  pw text := coalesce(p_password, ''); code text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g'); adm boolean;
begin
  select * into u from mapmate_users where email = e;
  select * into s from mapmate_secrets where email = e;
  if s.email is not null and s.locked_until > now() then return jsonb_build_object('status', 'locked', 'until', s.locked_until); end if;
  if u.email is null or u.status <> 'active' or s.email is null or not s.totp_on or s.pw_hash is null then return jsonb_build_object('status', 'not_set_up'); end if;
  adm := u.role = 'admin';
  if adm and (pw = '' or code = '') then return jsonb_build_object('status', 'password_and_code_required'); end if;
  if not adm and pw = '' and code = '' then return jsonb_build_object('status', 'password_or_code_required'); end if;
  if pw <> '' and extensions.crypt(pw, s.pw_hash) <> s.pw_hash then bad := true; end if;
  if not bad and code <> '' and mapmate__totp_check(e, code, false) is null then bad := true; end if;
  if bad then
    perform mapmate__fail(e);
    return jsonb_build_object('status', 'wrong', 'admin', adm);
  end if;
  update mapmate_secrets set failed = 0, locked_until = null where email = e;
  return mapmate__session(e, p_ua);
end $function$
;

CREATE OR REPLACE FUNCTION public.mapmate_reset_confirm(p_setup text, p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r mapmate_resets; st bigint := floor(extract(epoch from now()) / 30)::bigint; k int; code text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g');
begin
  select * into r from mapmate_resets where token_hash = mapmate__sha(coalesce(p_setup, '')) and kind = 'setup' for update;
  if r.token_hash is null or r.used_at is not null or r.expires_at <= now() or r.tries >= 5 then return jsonb_build_object('status', 'expired'); end if;
  for k in -1 .. 1 loop
    if mapmate__totp(r.totp_new, st + k) = code then
      update mapmate_resets set confirmed_at = now(), totp_step = st + k where token_hash = r.token_hash;
      return jsonb_build_object('status', 'ok');
    end if;
  end loop;
  update mapmate_resets set tries = tries + 1 where token_hash = r.token_hash;
  return jsonb_build_object('status', 'wrong_code');
end $function$
;

CREATE OR REPLACE FUNCTION public.mapmate_reset_start(p_email text, p_password text DEFAULT NULL::text, p_code text DEFAULT NULL::text, p_reset_code text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e text := lower(trim(coalesce(p_email, ''))); u mapmate_users; s mapmate_secrets; ok boolean; pf text; ah text;
  pw text := coalesce(p_password, ''); code text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g');
  rc text := upper(regexp_replace(coalesce(p_reset_code, ''), '[^A-Za-z0-9]', '', 'g'));
  raw text := encode(extensions.gen_random_bytes(24), 'hex'); sec bytea := extensions.gen_random_bytes(20); usable boolean;
begin
  select * into u from mapmate_users where email = e;
  select * into s from mapmate_secrets where email = e for update;   -- one try at a time per account
  usable := u.email is not null and u.status = 'active' and coalesce(s.totp_on, false) and s.pw_hash is not null and coalesce(s.locked_until <= now(), true);
  -- the password work is always done, so the answer takes the same time for an email that does not exist
  ok := pw = '' or extensions.crypt(pw, coalesce(s.pw_hash, extensions.gen_salt('bf', 12))) = coalesce(s.pw_hash, '');
  if not usable then return jsonb_build_object('status', 'wrong'); end if;   -- unknown, blocked, locked, not set up: same answer
  if rc <> '' then
    pf := 'admin_code'; ah := mapmate__sha(e || ':' || rc);
    ok := exists (select 1 from mapmate_resets where token_hash = ah and email = e and kind = 'approval' and used_at is null and expires_at > now());
  else
    pf := concat_ws('+', case when pw <> '' then 'password' end, case when code <> '' then 'app_code' end);
    if (pw = '' and code = '') or (u.role = 'admin' and (pw = '' or code = '')) then ok := false; end if;   -- admins need both
    if ok and code <> '' then ok := mapmate__totp_check(e, code, false) is not null; end if;
  end if;
  if not ok then perform mapmate__fail(e); return jsonb_build_object('status', 'wrong'); end if;
  if (select count(*) from mapmate_resets where email = e and kind = 'setup' and created_at > now() - interval '1 hour') >= 10 then return jsonb_build_object('status', 'too_many'); end if;
  update mapmate_secrets set failed = 0, locked_until = null where email = e;
  update mapmate_resets set used_at = now() where email = e and kind = 'setup' and used_at is null;   -- only the newest QR works
  insert into mapmate_resets(token_hash, email, kind, proof, approval_hash, totp_new, created_by, expires_at)
    values (mapmate__sha(raw), e, 'setup', pf, ah, sec, e, now() + interval '20 minutes');
  return jsonb_build_object('status', 'setup', 'setup_token', raw, 'secret', mapmate__b32(sec), 'email', e, 'name', u.name);
end $function$
;

CREATE OR REPLACE FUNCTION public.mapmate_setup_code(p_email text, p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e text := lower(trim(coalesce(p_email, ''))); s mapmate_secrets; raw text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  select * into s from mapmate_secrets where email = e;
  if s.email is null or not s.totp_on or s.pw_hash is not null or not exists (select 1 from mapmate_users where email = e and status = 'active') then return jsonb_build_object('status', 'expired'); end if;
  if s.locked_until > now() then return jsonb_build_object('status', 'locked', 'until', s.locked_until); end if;
  if mapmate__totp_check(e, p_code, false) is null then perform mapmate__fail(e); return jsonb_build_object('status', 'wrong_code'); end if;
  update mapmate_secrets set failed = 0, locked_until = null where email = e;
  update mapmate_links set used_at = now() where email = e and kind = 'pwset' and used_at is null;
  insert into mapmate_links(token_hash, email, kind, created_by, expires_at) values (mapmate__sha(raw), e, 'pwset', 'first-time setup', now() + interval '15 minutes');
  return jsonb_build_object('status', 'ok', 'pwset', raw, 'email', e);
end $function$
;

CREATE OR REPLACE FUNCTION public.mapmate_setup_confirm(p_setup text, p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare l mapmate_links; raw text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  select * into l from mapmate_links where token_hash = mapmate__sha(coalesce(p_setup, '')) and kind = 'mfa' for update;
  if l.token_hash is null or l.used_at is not null or l.expires_at <= now() then return jsonb_build_object('status', 'expired'); end if;
  if exists (select 1 from mapmate_secrets where email = l.email and locked_until > now()) then return jsonb_build_object('status', 'locked'); end if;
  if mapmate__totp_check(l.email, p_code, true) is null then perform mapmate__fail(l.email); return jsonb_build_object('status', 'wrong_code'); end if;
  update mapmate_secrets set totp_on = true, failed = 0, locked_until = null where email = l.email;
  update mapmate_links set used_at = now() where token_hash = l.token_hash or token_hash = l.link_ref;
  update mapmate_links set used_at = now() where email = l.email and kind = 'pwset' and used_at is null;
  insert into mapmate_links(token_hash, email, kind, created_by, expires_at) values (mapmate__sha(raw), l.email, 'pwset', 'first-time setup', now() + interval '15 minutes');
  return jsonb_build_object('status', 'ok', 'pwset', raw, 'email', l.email);
end $function$
;

CREATE OR REPLACE FUNCTION public.mapmate_signin_join(p_email text, p_join text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e text := lower(trim(coalesce(p_email, ''))); u mapmate_users; s mapmate_secrets; r jsonb; jc text;
begin
  select * into u from mapmate_users where email = e;
  if u.email is null then
    -- a new person: company email only, optional team join code, rate-limited
    if e !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$' or not (split_part(e, '@', 2) = any(mapmate__domains())) then return jsonb_build_object('status', 'not_allowed'); end if;
    if (select count(*) from mapmate_join_tries where not ok and at > now() - interval '1 hour') >= 20
       or (select count(*) from mapmate_users where created_by = 'self-setup' and created_at > now() - interval '1 hour') >= mapmate__setting('self_join_per_hour', 30) then
      return jsonb_build_object('status', 'too_many');
    end if;
    jc := mapmate__join_code();
    if jc <> '' then
      if coalesce(btrim(p_join), '') = '' then return jsonb_build_object('status', 'need_join_code'); end if;
      if upper(btrim(p_join)) <> upper(jc) then insert into mapmate_join_tries(email, ok) values (e, false); return jsonb_build_object('status', 'wrong_join_code'); end if;
    end if;
    insert into mapmate_users(email, role, status, created_by) values (e, 'user', 'active', 'self-setup') returning * into u;
    insert into mapmate_join_tries(email, ok) values (e, true);
  end if;
  if u.status = 'removed' then return jsonb_build_object('status', 'removed'); end if;
  if u.status <> 'active' then return jsonb_build_object('status', u.status); end if;
  select * into s from mapmate_secrets where email = e;
  if s.email is not null and s.locked_until > now() then return jsonb_build_object('status', 'locked', 'until', s.locked_until); end if;
  if coalesce(s.totp_on, false) and s.pw_hash is not null then return jsonb_build_object('status', 'signin', 'email', e, 'admin', u.role = 'admin'); end if;
  if coalesce(s.totp_on, false) then return jsonb_build_object('status', 'need_password', 'email', e); end if;
  if (select count(*) from mapmate_links where email = e and kind = 'mfa' and created_at > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('status', 'too_many');
  end if;
  insert into mapmate_secrets(email) values (e) on conflict (email) do nothing;
  update mapmate_secrets set totp_secret = null, totp_on = false, totp_last = null where email = e;
  r := mapmate__mfa_setup(e);
  update mapmate_links set created_by = 'first-time setup' where token_hash = mapmate__sha(r ->> 'setup_token');
  return r || jsonb_build_object('status', 'setup', 'name', u.name, 'role', u.role);
end $function$
;
