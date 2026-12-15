-- 15 Dec (user's decision): first-time sign-in without a setup link.
-- Email -> Proceed. Added by an admin and not set up -> QR + first app code -> own password -> signed in (1 year).
-- Already set up -> email + password + app code. Not added -> "Ask an admin to add you".
-- Protection: setup only for emails an admin added and that are not set up yet; every Proceed makes a NEW QR key
-- (an earlier half-finished setup stops working); at most 10 setup starts per email per hour; wrong codes lock
-- the account for 15 minutes after 5 tries; admins get a "first-time setup" notification with one-click Reset / Block.
-- Everyone now has a password (simple rule: at least 8 characters) + the authenticator code.

alter table public.mapmate_links drop constraint if exists mapmate_links_kind_check;
alter table public.mapmate_links add constraint mapmate_links_kind_check check (kind in ('invite', 'reset', 'mfa', 'pwset'));
create or replace function public.mapmate__needs_pw(p_role text) returns boolean language sql immutable set search_path = public as $$ select true $$;

create or replace function public.mapmate__fail(p_email text) returns void
language sql security definer set search_path = public as $$
  update mapmate_secrets set failed = failed + 1, locked_until = case when failed + 1 >= 5 then now() + interval '15 minutes' else locked_until end where email = p_email;
  update mapmate_secrets set failed = 0 where email = p_email and failed >= 5;
$$;

-- step 1: email -> what comes next
create or replace function public.mapmate_signin_start(p_email text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, ''))); u mapmate_users; s mapmate_secrets; r jsonb;
begin
  select * into u from mapmate_users where email = e;
  if u.email is null or u.status = 'removed' then return jsonb_build_object('status', 'not_added'); end if;
  if u.status <> 'active' then return jsonb_build_object('status', u.status); end if;
  select * into s from mapmate_secrets where email = e;
  if s.email is not null and s.locked_until > now() then return jsonb_build_object('status', 'locked', 'until', s.locked_until); end if;
  if coalesce(s.totp_on, false) and s.pw_hash is not null then return jsonb_build_object('status', 'signin', 'email', e); end if;
  if coalesce(s.totp_on, false) then return jsonb_build_object('status', 'need_password', 'email', e); end if;   -- app set up, password not yet
  if (select count(*) from mapmate_links where email = e and kind = 'mfa' and created_at > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('status', 'too_many');
  end if;
  insert into mapmate_secrets(email) values (e) on conflict (email) do nothing;
  update mapmate_secrets set totp_secret = null, totp_on = false, totp_last = null where email = e;   -- a new QR key every time
  r := mapmate__mfa_setup(e);
  update mapmate_links set created_by = 'first-time setup' where token_hash = mapmate__sha(r ->> 'setup_token');
  return r || jsonb_build_object('status', 'setup', 'name', u.name, 'role', u.role);
end $$;

-- step 2a (new): the first code from the app proves the QR was scanned -> a 15-minute token to choose the password
create or replace function public.mapmate_setup_confirm(p_setup text, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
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
end $$;

-- step 2b (app already set up, no password yet): a fresh app code -> the same password token
create or replace function public.mapmate_setup_code(p_email text, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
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
end $$;

-- step 3: own password -> signed in; the admins are told
create or replace function public.mapmate_setup_password(p_pwset text, p_password text, p_name text default null, p_ua text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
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
  update mapmate_links set used_at = now() where email = u.email and kind in ('invite', 'reset') and used_at is null;   -- older setup links stop working
  update mapmate_sessions set ended_at = now(), ended_by = 'new sign-in setup' where email = u.email and ended_at is null;
  insert into mapmate_notifications(kind, data) values ('first_setup', jsonb_build_object('email', u.email, 'name', u.name, 'role', u.role, 'ua', left(coalesce(p_ua, ''), 300)));
  return mapmate__session(u.email, p_ua);
end $$;

-- admin: one-click reset (lost phone, forgotten password, or a setup the person did not do). They set up again from the sign-in page.
create or replace function public.mapmate_admin_reset(p_token uuid, p_email text) returns jsonb
language plpgsql security definer set search_path = public as $$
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
end $$;

revoke execute on function public.mapmate__fail(text) from public, anon, authenticated;
grant execute on function public.mapmate_signin_start(text), public.mapmate_setup_confirm(text, text), public.mapmate_setup_code(text, text),
  public.mapmate_setup_password(text, text, text, text), public.mapmate_admin_reset(uuid, text) to anon, authenticated;
