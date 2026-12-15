-- 15 Dec (user's decision): everyone signs in with email + the 6-digit authenticator-app code; admins also type their password.
-- First setup only from an admin's one-time setup link (QR scanned once). Then a 1-year session on that browser, renewed on use.
-- No emails are sent at all (no Supabase email, so no "email rate limit exceeded").

alter table public.mapmate_links add column if not exists reset_pw boolean not null default false;
alter table public.mapmate_links add column if not exists link_ref text;   -- the mfa step remembers which setup link it came from
update public.mapmate_settings set value = '"everyone"' where key = 'mfa_for';
create or replace function public.mapmate__needs_mfa(p_role text) returns boolean language sql stable set search_path = public as $$ select true $$;
create or replace function public.mapmate__needs_pw(p_role text) returns boolean language sql immutable set search_path = public as $$ select p_role = 'admin' $$;

-- sign in: email + app code (+ password for admins). 5 wrong tries -> 15 minutes locked.
create or replace function public.mapmate_code_login(p_email text, p_code text, p_password text default null, p_ua text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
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
end $$;

create or replace function public.mapmate_link_info(p_link text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l mapmate_links; u mapmate_users;
begin
  select * into l from mapmate_links where token_hash = mapmate__sha(coalesce(p_link, '')) and kind in ('invite', 'reset');
  if l.token_hash is null then return jsonb_build_object('status', 'invalid'); end if;
  if l.used_at is not null then return jsonb_build_object('status', 'used'); end if;
  if l.expires_at <= now() then return jsonb_build_object('status', 'expired'); end if;
  select * into u from mapmate_users where email = l.email;
  if u.status <> 'active' then return jsonb_build_object('status', 'not_active_user'); end if;
  return jsonb_build_object('status', 'ok', 'kind', l.kind, 'email', u.email, 'name', u.name, 'role', u.role,
    'password', mapmate__needs_pw(u.role) and (l.kind = 'invite' or l.reset_pw or not exists (select 1 from mapmate_secrets x where x.email = u.email and x.pw_hash is not null)),
    'app', l.kind = 'invite' or l.reset_mfa or not coalesce((select totp_on from mapmate_secrets x where x.email = u.email), false));
end $$;

-- the one-time link: name (first time), password (admins), then the QR setup. The link is used up only when the QR setup finishes.
create or replace function public.mapmate_link_use(p_link text, p_password text, p_name text default null, p_ua text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l mapmate_links; u mapmate_users; prob text; info jsonb; r jsonb;
begin
  info := mapmate_link_info(p_link); if info ->> 'status' <> 'ok' then return info; end if;
  select * into l from mapmate_links where token_hash = mapmate__sha(p_link) for update;
  select * into u from mapmate_users where email = l.email;
  if nullif(trim(p_name), '') is not null then update mapmate_users set name = left(trim(p_name), 80) where email = u.email returning * into u; end if;
  if coalesce(u.name, '') = '' then return jsonb_build_object('status', 'name_needed'); end if;
  insert into mapmate_secrets(email) values (u.email) on conflict (email) do nothing;
  if (info ->> 'password')::boolean then
    prob := mapmate__pw_problem(p_password, u.email, u.name); if prob is not null then return jsonb_build_object('status', prob); end if;
    update mapmate_secrets set pw_hash = extensions.crypt(p_password, extensions.gen_salt('bf', 12)), pw_set_at = now(), failed = 0, locked_until = null, updated_at = now() where email = u.email;
  end if;
  if (info ->> 'app')::boolean then
    update mapmate_secrets set totp_secret = null, totp_on = false, totp_last = null where email = u.email;
    r := mapmate__mfa_setup(u.email);
    update mapmate_links set link_ref = l.token_hash where token_hash = mapmate__sha(r ->> 'setup_token');
    return r;
  end if;
  update mapmate_links set used_at = now() where token_hash = l.token_hash;
  update mapmate_sessions set ended_at = now(), ended_by = 'reset link' where email = u.email and ended_at is null;
  return mapmate__session(u.email, p_ua);
end $$;

create or replace function public.mapmate_mfa_enable(p_setup text, p_code text, p_ua text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l mapmate_links; u mapmate_users;
begin
  select * into l from mapmate_links where token_hash = mapmate__sha(coalesce(p_setup, '')) and kind = 'mfa' for update;
  if l.token_hash is null or l.used_at is not null or l.expires_at <= now() then return jsonb_build_object('status', 'expired'); end if;
  if mapmate__totp_check(l.email, p_code, true) is null then return jsonb_build_object('status', 'wrong_code'); end if;
  select * into u from mapmate_users where email = l.email;
  if u.status <> 'active' then return jsonb_build_object('status', u.status); end if;
  update mapmate_secrets set totp_on = true, failed = 0, locked_until = null where email = l.email;
  update mapmate_links set used_at = now() where token_hash = l.token_hash or token_hash = l.link_ref;   -- the setup link is now used up
  update mapmate_sessions set ended_at = now(), ended_by = 'new authenticator' where email = l.email and ended_at is null;   -- a lost phone's sessions end
  return mapmate__session(l.email, p_ua);
end $$;

-- admin: setup link (new person) or reset link (lost phone = new authenticator; admins: also a new password)
create or replace function public.mapmate_admin_link(p_token uuid, p_email text, p_reset_mfa boolean default true, p_hours int default 72, p_reset_pw boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a mapmate_users; e text := lower(trim(coalesce(p_email, ''))); u mapmate_users; set_up boolean; r jsonb;
begin
  a := mapmate__admin(p_token);
  select * into u from mapmate_users where email = e;
  if u.email is null or u.status <> 'active' then raise exception 'MAPMATE_NOT_ACTIVE: add or unblock this user first'; end if;
  set_up := coalesce((select totp_on from mapmate_secrets where email = e), false);
  if set_up and e = a.email then raise exception 'MAPMATE_SELF: ask another admin for your reset link'; end if;
  if set_up and not coalesce(p_reset_mfa, false) and not coalesce(p_reset_pw, false) then raise exception 'MAPMATE_NOTHING: choose what to reset'; end if;
  update mapmate_notifications set seen_by = array_append(seen_by, a.email) where kind = 'reset_request' and data ->> 'email' = e and not (a.email = any(seen_by));
  r := mapmate__new_link(e, case when set_up then 'reset' else 'invite' end, a.email, p_hours, case when set_up then coalesce(p_reset_mfa, false) else true end);
  update mapmate_links set reset_pw = set_up and coalesce(p_reset_pw, false) and u.role = 'admin' where token_hash = mapmate__sha(r ->> 'link_token');
  if set_up and coalesce(p_reset_mfa, false) then   -- lost phone: the old app codes stop working now, and that person is signed out everywhere
    update mapmate_secrets set totp_on = false, totp_secret = null, totp_last = null where email = e;
    update mapmate_sessions set ended_at = now(), ended_by = 'authenticator reset by ' || a.email where email = e and ended_at is null;
  end if;
  return r || jsonb_build_object('kind', case when set_up then 'reset' else 'invite' end);
end $$;

create or replace function public.mapmate_admin_users(p_token uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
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
end $$;

drop function if exists public.mapmate_pw_login(text, text, text, text);
drop function if exists public.mapmate_admin_link(uuid, text, boolean, int);
drop function if exists public.mapmate_admin_mfa_for(uuid, text);
revoke execute on function public.mapmate__needs_pw(text) from public, anon, authenticated;
grant execute on function public.mapmate_code_login(text, text, text, text), public.mapmate_admin_link(uuid, text, boolean, int, boolean) to anon, authenticated;
