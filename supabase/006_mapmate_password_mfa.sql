-- MapMate sign-in, the same way as the Hotel Mapping Audit portal:
-- admin adds an email -> one-time setup link -> the user creates a password -> email + password sign-in,
-- plus a 6-digit authenticator-app code (Google / Microsoft Authenticator, scanned once from a QR code)
-- for admins (setting mfa_for = 'admins', the audit default) or for everyone (mfa_for = 'everyone').
-- MapMate keeps its own tables (mapmate_secrets, mapmate_links); nothing of the audit portal is read or changed.
-- Helpers are copies of the audit portal's private.sha / b32 / totp / pw_problem so MapMate does not depend on them.

create table if not exists public.mapmate_secrets (
  email text primary key references public.mapmate_users(email),
  pw_hash text,
  pw_set_at timestamptz,
  failed int not null default 0,
  locked_until timestamptz,
  totp_secret bytea,
  totp_on boolean not null default false,
  totp_last bigint,
  updated_at timestamptz default now()
);
create table if not exists public.mapmate_links (
  token_hash text primary key,
  email text not null references public.mapmate_users(email),
  kind text not null check (kind in ('invite', 'reset', 'mfa')),
  reset_mfa boolean not null default false,
  created_by text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
create index if not exists mapmate_links_email on public.mapmate_links(email);
alter table public.mapmate_secrets enable row level security;   -- no policies: only the functions below can read them
alter table public.mapmate_links enable row level security;
revoke all on public.mapmate_secrets, public.mapmate_links from anon, authenticated;
insert into public.mapmate_settings(key, value) values ('mfa_for', '"admins"') on conflict (key) do nothing;

create or replace function public.mapmate__sha(t text) returns text language sql immutable set search_path = '' as
$$ select encode(extensions.digest(t, 'sha256'), 'hex') $$;

create or replace function public.mapmate__b32(b bytea) returns text language plpgsql immutable set search_path = '' as $$
declare a text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; bits int := 0; val int := 0; out text := ''; i int;
begin
  for i in 0 .. length(b) - 1 loop
    val := (val << 8) | get_byte(b, i); bits := bits + 8;
    while bits >= 5 loop out := out || substr(a, ((val >> (bits - 5)) & 31) + 1, 1); bits := bits - 5; end loop;
    val := val & ((1 << bits) - 1);
  end loop;
  if bits > 0 then out := out || substr(a, ((val << (5 - bits)) & 31) + 1, 1); end if;
  return out;
end $$;

create or replace function public.mapmate__totp(secret bytea, step bigint) returns text language plpgsql immutable set search_path = '' as $$
declare h bytea := extensions.hmac(int8send(step), secret, 'sha1'); o int; v bigint;
begin
  o := get_byte(h, 19) & 15;
  v := ((get_byte(h, o) & 127)::bigint << 24) | (get_byte(h, o + 1)::bigint << 16) | (get_byte(h, o + 2)::bigint << 8) | get_byte(h, o + 3)::bigint;
  return lpad((v % 1000000)::text, 6, '0');
end $$;

create or replace function public.mapmate__pw_problem(p text, p_email text, p_name text) returns text language plpgsql immutable set search_path = '' as $$
declare lp text := lower(coalesce(p, '')); part text;
  src text := lower(split_part(coalesce(p_email, ''), '@', 1) || ' ' || coalesce(p_name, '') || ' ' || split_part(split_part(coalesce(p_email, ''), '@', 2), '.', 1));
begin
  if length(coalesce(p, '')) < 8 then return 'too_short'; end if;
  if p !~ '[A-Z]' then return 'no_upper'; end if;
  if p !~ '[0-9]' then return 'no_number'; end if;
  if p !~ '[^A-Za-z0-9]' then return 'no_symbol'; end if;
  foreach part in array regexp_split_to_array(src, '[^a-z]+') loop
    if length(part) >= 3 and position(part in lp) > 0 then return 'contains_name'; end if;
  end loop;
  foreach part in array regexp_split_to_array(src, '[^0-9]+') loop
    if length(part) >= 2 and position(part in lp) > 0 then return 'contains_name'; end if;
  end loop;
  if lp ~ '(admin|password|passw0rd|qwerty|123|000|welcome|letmein|iloveyou|abc123|vervotech|mapmate)' or lp ~ '^[a-z]+[@#$!._-]?[0-9]{1,6}[@#$!._-]?$' then return 'too_common'; end if;
  return null;
end $$;

-- does this role need the authenticator code? (setting mfa_for: admins | everyone)
create or replace function public.mapmate__needs_mfa(p_role text) returns boolean language sql stable set search_path = public as $$
  select p_role = 'admin' or coalesce((select value #>> '{}' from mapmate_settings where key = 'mfa_for'), 'admins') = 'everyone'
$$;

-- a 6-digit code that is right now (+-30 s) and not used before (no replay)
create or replace function public.mapmate__totp_check(p_email text, p_code text, p_pending boolean) returns bigint
language plpgsql security definer set search_path = public as $$
declare s mapmate_secrets; st bigint := floor(extract(epoch from now()) / 30)::bigint; k int;
begin
  select * into s from mapmate_secrets where email = p_email;
  if s.email is null or s.totp_secret is null or (not p_pending and not s.totp_on) or coalesce(p_code, '') !~ '^\d{6}$' then return null; end if;
  for k in -1 .. 1 loop
    if mapmate__totp(s.totp_secret, st + k) = p_code and (s.totp_last is null or st + k > s.totp_last) then
      update mapmate_secrets set totp_last = st + k where email = p_email; return st + k;
    end if;
  end loop;
  return null;
end $$;

create or replace function public.mapmate__new_link(p_email text, p_kind text, p_by text, p_hours int, p_reset_mfa boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare raw text := encode(extensions.gen_random_bytes(32), 'hex'); exp timestamptz := now() + make_interval(hours => greatest(1, least(coalesce(p_hours, 72), 168)));
begin
  update mapmate_links set used_at = now() where email = p_email and kind = p_kind and used_at is null;   -- one live link per person
  insert into mapmate_links(token_hash, email, kind, reset_mfa, created_by, expires_at) values (mapmate__sha(raw), p_email, p_kind, coalesce(p_reset_mfa, false), p_by, exp);
  return jsonb_build_object('status', 'ok', 'link_token', raw, 'expires_at', exp, 'email', p_email);
end $$;

-- new MapMate session (90 days, renewed while used), same as before
create or replace function public.mapmate__session(p_email text, p_ua text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u mapmate_users; t uuid;
begin
  update mapmate_users set last_login = now() where email = p_email returning * into u;
  insert into mapmate_sessions(email, expires_at, user_agent)
    values (p_email, now() + make_interval(days => mapmate__setting('session_days', 90)::int), left(p_ua, 300)) returning token into t;
  return jsonb_build_object('status', 'ok', 'token', t, 'email', u.email, 'name', u.name, 'role', u.role);
end $$;

-- QR setup: a fresh secret + a 10-minute one-time setup token (only after a password or a setup link proved who it is)
create or replace function public.mapmate__mfa_setup(p_email text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare raw text := encode(extensions.gen_random_bytes(24), 'hex'); sec bytea;
begin
  insert into mapmate_secrets(email) values (p_email) on conflict (email) do nothing;
  select totp_secret into sec from mapmate_secrets where email = p_email;
  if sec is null then sec := extensions.gen_random_bytes(20); update mapmate_secrets set totp_secret = sec, totp_on = false, totp_last = null where email = p_email; end if;
  update mapmate_links set used_at = now() where email = p_email and kind = 'mfa' and used_at is null;
  insert into mapmate_links(token_hash, email, kind, created_by, expires_at) values (mapmate__sha(raw), p_email, 'mfa', 'sign-in', now() + interval '10 minutes');
  return jsonb_build_object('status', 'mfa_setup', 'setup_token', raw, 'secret', mapmate__b32(sec), 'email', p_email);
end $$;

-- ---------- sign in: email + password (+ app code) ----------
create or replace function public.mapmate_pw_login(p_email text, p_password text, p_code text default null, p_ua text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, ''))); u mapmate_users; s mapmate_secrets;
begin
  select * into u from mapmate_users where email = e;
  select * into s from mapmate_secrets where email = e;
  if s.email is not null and s.locked_until > now() then return jsonb_build_object('status', 'locked', 'until', s.locked_until); end if;
  if u.email is null or s.pw_hash is null or extensions.crypt(coalesce(p_password, ''), s.pw_hash) <> s.pw_hash then
    if s.email is not null then   -- 5 wrong tries -> locked for 15 minutes
      update mapmate_secrets set failed = failed + 1, locked_until = case when failed + 1 >= 5 then now() + interval '15 minutes' else locked_until end where email = e;
      update mapmate_secrets set failed = 0 where email = e and failed >= 5;
    end if;
    return jsonb_build_object('status', case when u.email is not null and u.status = 'active' and s.pw_hash is null then 'no_password' else 'wrong' end);
  end if;
  if u.status <> 'active' then return jsonb_build_object('status', u.status); end if;
  if mapmate__needs_mfa(u.role) then
    if not s.totp_on then return mapmate__mfa_setup(e); end if;
    if mapmate__totp_check(e, p_code, false) is null then
      if coalesce(p_code, '') <> '' then
        update mapmate_secrets set failed = failed + 1, locked_until = case when failed + 1 >= 5 then now() + interval '15 minutes' else locked_until end where email = e;
        update mapmate_secrets set failed = 0 where email = e and failed >= 5;
        return jsonb_build_object('status', 'wrong_code');
      end if;
      return jsonb_build_object('status', 'mfa_required');
    end if;
  end if;
  update mapmate_secrets set failed = 0, locked_until = null where email = e;
  return mapmate__session(e, p_ua);
end $$;

-- finish the QR setup with the first code from the app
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
  update mapmate_links set used_at = now() where token_hash = l.token_hash;
  return mapmate__session(l.email, p_ua);
end $$;

-- ---------- one-time setup / reset links (#setup=<token>) ----------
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
  return jsonb_build_object('status', 'ok', 'kind', l.kind, 'email', u.email, 'name', u.name, 'role', u.role, 'mfa', mapmate__needs_mfa(u.role));
end $$;

-- the link sets the password; if this person needs the app code, the QR setup follows at once (same one-time link proves who it is)
create or replace function public.mapmate_link_use(p_link text, p_password text, p_name text default null, p_ua text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l mapmate_links; u mapmate_users; prob text;
begin
  select * into l from mapmate_links where token_hash = mapmate__sha(coalesce(p_link, '')) and kind in ('invite', 'reset') for update;
  if l.token_hash is null then return jsonb_build_object('status', 'invalid'); end if;
  if l.used_at is not null then return jsonb_build_object('status', 'used'); end if;
  if l.expires_at <= now() then return jsonb_build_object('status', 'expired'); end if;
  select * into u from mapmate_users where email = l.email;
  if u.status <> 'active' then return jsonb_build_object('status', 'not_active_user'); end if;
  if nullif(trim(p_name), '') is not null then update mapmate_users set name = left(trim(p_name), 80) where email = u.email returning * into u; end if;
  prob := mapmate__pw_problem(p_password, u.email, u.name); if prob is not null then return jsonb_build_object('status', prob); end if;
  insert into mapmate_secrets(email, pw_hash, pw_set_at, failed, locked_until, updated_at) values (u.email, extensions.crypt(p_password, extensions.gen_salt('bf', 12)), now(), 0, null, now())
    on conflict (email) do update set pw_hash = excluded.pw_hash, pw_set_at = now(), failed = 0, locked_until = null, updated_at = now();
  if l.reset_mfa or l.kind = 'invite' then update mapmate_secrets set totp_secret = null, totp_on = false, totp_last = null where email = u.email; end if;
  update mapmate_links set used_at = now() where token_hash = l.token_hash;
  update mapmate_sessions set ended_at = now(), ended_by = 'password ' || l.kind where email = u.email and ended_at is null;
  if mapmate__needs_mfa(u.role) and not coalesce((select totp_on from mapmate_secrets where email = u.email), false) then return mapmate__mfa_setup(u.email); end if;
  return mapmate__session(u.email, p_ua);
end $$;

-- "Forgot password?": tells the admins (they send a reset link); says nothing about whether the email exists
create or replace function public.mapmate_request_reset(p_email text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, ''))); u mapmate_users;
begin
  select * into u from mapmate_users where email = e and status = 'active';
  if u.email is not null and not exists (select 1 from mapmate_notifications where kind = 'reset_request' and data ->> 'email' = e and created_at > now() - interval '1 hour') then
    insert into mapmate_notifications(kind, data) values ('reset_request', jsonb_build_object('email', e, 'name', u.name));
  end if;
  return jsonb_build_object('status', 'ok');
end $$;

-- ---------- admin: setup link / reset link ----------
create or replace function public.mapmate_admin_link(p_token uuid, p_email text, p_reset_mfa boolean default false, p_hours int default 72) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a mapmate_users; e text := lower(trim(coalesce(p_email, ''))); u mapmate_users; has_pw boolean;
begin
  a := mapmate__admin(p_token);
  select * into u from mapmate_users where email = e;
  if u.email is null or u.status <> 'active' then raise exception 'MAPMATE_NOT_ACTIVE: add or unblock this user first'; end if;
  has_pw := exists (select 1 from mapmate_secrets where email = e and pw_hash is not null);
  if has_pw and e = a.email then raise exception 'MAPMATE_SELF: ask another admin for your reset link'; end if;
  update mapmate_notifications set seen_by = array_append(seen_by, a.email) where kind = 'reset_request' and data ->> 'email' = e and not (a.email = any(seen_by));
  return mapmate__new_link(e, case when has_pw then 'reset' else 'invite' end, a.email, p_hours, p_reset_mfa) || jsonb_build_object('kind', case when has_pw then 'reset' else 'invite' end);
end $$;

-- Users & access list: same as before plus sign-in state (password set, app code on, link waiting)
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
      'needs_mfa', mapmate__needs_mfa(u.role))
    order by u.role, u.name nulls last, u.email) from mapmate_users u where u.status <> 'removed'), '[]');
end $$;

revoke execute on function public.mapmate__sha(text), public.mapmate__b32(bytea), public.mapmate__totp(bytea, bigint), public.mapmate__pw_problem(text, text, text),
  public.mapmate__needs_mfa(text), public.mapmate__totp_check(text, text, boolean), public.mapmate__new_link(text, text, text, int, boolean),
  public.mapmate__session(text, text), public.mapmate__mfa_setup(text) from public, anon, authenticated;
grant execute on function public.mapmate_pw_login(text, text, text, text), public.mapmate_mfa_enable(text, text, text), public.mapmate_link_info(text),
  public.mapmate_link_use(text, text, text, text), public.mapmate_request_reset(text), public.mapmate_admin_link(uuid, text, boolean, int) to anon, authenticated;
