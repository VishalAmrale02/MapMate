-- MapMate 023 (24 Dec 2026): reset your own sign-in from the sign-in page, with a new QR code.
-- A new QR is shown only after a proof of who is asking:
--   users : their password (lost / new phone) OR a code from the old authenticator (forgot the password)
--   admins: both of them
--   anyone who has neither: a one-time reset code that an admin gives them (8 characters, 24 hours, works once)
-- The old password and authenticator keep working until the last step is finished, so a half-done reset locks nobody out.
-- 5 wrong tries lock the account for 15 minutes (same lock as sign-in). Admins get a notification for every finished reset.
-- Only NEW things: 1 table + 4 functions. No existing table, function or row is changed when this runs.
-- No DROP, DELETE or TRUNCATE; every UPDATE has a WHERE. Undo file: supabase/023_undo.sql.

create table if not exists public.mapmate_resets (
  token_hash text primary key,
  email text not null references public.mapmate_users(email),
  kind text not null check (kind in ('approval', 'setup')),   -- approval = code given by an admin; setup = a reset in progress
  proof text,                                                  -- password | app_code | password+app_code | admin_code
  approval_hash text,                                          -- setup only: the admin code it came from
  totp_new bytea,                                              -- setup only: the new authenticator key, not in use until the end
  totp_step bigint,
  tries int not null default 0,
  created_by text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  confirmed_at timestamptz,
  used_at timestamptz
);
create index if not exists mapmate_resets_email on public.mapmate_resets(email);
alter table public.mapmate_resets enable row level security;   -- no policies: only the functions below can read it
revoke all on public.mapmate_resets from anon, authenticated;

-- step 1: proof -> a new QR key (kept aside; the account is not changed yet)
create or replace function public.mapmate_reset_start(p_email text, p_password text default null, p_code text default null, p_reset_code text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, ''))); u mapmate_users; s mapmate_secrets; ok boolean; pf text; ah text;
  pw text := coalesce(p_password, ''); code text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g');
  rc text := upper(regexp_replace(coalesce(p_reset_code, ''), '[^A-Za-z0-9]', '', 'g'));
  raw text := encode(extensions.gen_random_bytes(24), 'hex'); sec bytea := extensions.gen_random_bytes(20);
begin
  select * into u from mapmate_users where email = e;
  select * into s from mapmate_secrets where email = e for update;   -- one try at a time per account
  if s.email is not null and s.locked_until > now() then return jsonb_build_object('status', 'locked', 'until', s.locked_until); end if;
  if u.email is null or u.status <> 'active' or s.email is null or not s.totp_on or s.pw_hash is null then return jsonb_build_object('status', 'not_set_up'); end if;
  if rc <> '' then
    pf := 'admin_code'; ah := mapmate__sha(e || ':' || rc);
    ok := exists (select 1 from mapmate_resets where token_hash = ah and email = e and kind = 'approval' and used_at is null and expires_at > now());
  else
    if u.role = 'admin' and (pw = '' or code = '') then return jsonb_build_object('status', 'password_and_code_required'); end if;
    if pw = '' and code = '' then return jsonb_build_object('status', 'password_or_code_required'); end if;
    pf := concat_ws('+', case when pw <> '' then 'password' end, case when code <> '' then 'app_code' end);
    ok := pw = '' or extensions.crypt(pw, s.pw_hash) = s.pw_hash;
    if ok and code <> '' then ok := mapmate__totp_check(e, code, false) is not null; end if;
  end if;
  if not ok then perform mapmate__fail(e); return jsonb_build_object('status', 'wrong'); end if;
  if (select count(*) from mapmate_resets where email = e and kind = 'setup' and created_at > now() - interval '1 hour') >= 10 then return jsonb_build_object('status', 'too_many'); end if;
  update mapmate_secrets set failed = 0, locked_until = null where email = e;
  update mapmate_resets set used_at = now() where email = e and kind = 'setup' and used_at is null;   -- only the newest QR works
  insert into mapmate_resets(token_hash, email, kind, proof, approval_hash, totp_new, created_by, expires_at)
    values (mapmate__sha(raw), e, 'setup', pf, ah, sec, e, now() + interval '20 minutes');
  return jsonb_build_object('status', 'setup', 'setup_token', raw, 'secret', mapmate__b32(sec), 'email', e, 'name', u.name);
end $$;

-- step 2: the first code from the NEW authenticator entry proves the QR was scanned
create or replace function public.mapmate_reset_confirm(p_setup text, p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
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
end $$;

-- step 3: new password -> password and authenticator are swapped together, every device is signed out, the admins are told
create or replace function public.mapmate_reset_finish(p_setup text, p_password text, p_ua text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r mapmate_resets; u mapmate_users; s mapmate_secrets; prob text;
begin
  select * into r from mapmate_resets where token_hash = mapmate__sha(coalesce(p_setup, '')) and kind = 'setup' for update;
  if r.token_hash is null or r.used_at is not null or r.expires_at <= now() or r.confirmed_at is null then return jsonb_build_object('status', 'expired'); end if;
  select * into u from mapmate_users where email = r.email;
  if u.status <> 'active' then return jsonb_build_object('status', u.status); end if;
  select * into s from mapmate_secrets where email = r.email for update;
  -- void if the sign-in was changed or reset meanwhile, if the admin code was used or replaced, or if the person became an admin
  if s.pw_hash is null or not s.totp_on or s.updated_at > r.created_at
     or (r.approval_hash is not null and not exists (select 1 from mapmate_resets where token_hash = r.approval_hash and used_at is null))
     or (u.role = 'admin' and r.proof in ('password', 'app_code')) then return jsonb_build_object('status', 'expired'); end if;
  prob := mapmate__pw_problem(p_password, u.email, u.name); if prob is not null then return jsonb_build_object('status', prob); end if;
  update mapmate_secrets set pw_hash = extensions.crypt(p_password, extensions.gen_salt('bf', 12)), pw_set_at = now(), totp_secret = r.totp_new, totp_on = true,
    totp_last = r.totp_step, failed = 0, locked_until = null, updated_at = now() where email = u.email;
  update mapmate_resets set used_at = now() where email = u.email and used_at is null;
  update mapmate_links set used_at = now() where email = u.email and used_at is null;
  update mapmate_sessions set ended_at = now(), ended_by = 'sign-in reset by themselves' where email = u.email and ended_at is null;
  insert into mapmate_notifications(kind, data) values ('self_reset', jsonb_build_object('email', u.email, 'name', u.name, 'role', u.role, 'proof', r.proof, 'ua', left(coalesce(p_ua, ''), 300)));
  return mapmate__session(u.email, p_ua);
end $$;

-- admin: a one-time reset code for someone who has neither the password nor the phone (shown once, only its hash is saved)
create or replace function public.mapmate_admin_reset_code(p_token uuid, p_email text)
returns jsonb language plpgsql security definer set search_path = public as $$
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
end $$;

grant execute on function public.mapmate_reset_start(text, text, text, text), public.mapmate_reset_confirm(text, text),
  public.mapmate_reset_finish(text, text, text), public.mapmate_admin_reset_code(uuid, text) to anon, authenticated;
