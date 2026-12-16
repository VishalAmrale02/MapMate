-- MapMate 017 (16 Dec 2026): company emails set themselves up (no admin needs to add them first).
-- Allowed domains and an optional team join code are settings that admins edit. Users sign in with their password OR their
-- authenticator code; admins keep password AND code. Admins are told about every new person and can block, reset or remove them.
-- MapMate tables and functions only. No DROP, DELETE or TRUNCATE; every UPDATE has a WHERE.
-- Restore point: the current definitions of the replaced functions are saved in supabase/017_backup_before.sql.

insert into mapmate_settings(key, value) values ('allowed_domains', '["vervotech.com"]'::jsonb), ('join_code', '""'::jsonb), ('self_join_per_hour', '30'::jsonb)
  on conflict (key) do nothing;
create table if not exists mapmate_join_tries (id bigserial primary key, email text, ok boolean not null, at timestamptz not null default now());
alter table mapmate_join_tries enable row level security;
revoke all on mapmate_join_tries from anon, authenticated;

create or replace function mapmate__domains() returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array(select lower(btrim(x)) from jsonb_array_elements_text(coalesce((select value from mapmate_settings where key = 'allowed_domains'), '[]')) x where btrim(x) <> ''), '{}')
$$;
create or replace function mapmate__join_code() returns text language sql stable security definer set search_path = public as $$
  select coalesce((select value #>> '{}' from mapmate_settings where key = 'join_code'), '')
$$;
revoke execute on function mapmate__domains() from public, anon, authenticated;
revoke execute on function mapmate__join_code() from public, anon, authenticated;

-- new function (the old one-argument mapmate_signin_start stays and now calls this one, so nothing is dropped)
create or replace function mapmate_signin_join(p_email text, p_join text)
returns jsonb language plpgsql security definer set search_path = public as $$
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
end $$;

create or replace function mapmate_signin_start(p_email text)
returns jsonb language sql security definer set search_path = public as $$ select mapmate_signin_join(p_email, null) $$;

-- users: password OR authenticator code; admins: password AND code (as before). 5 wrong tries = 15 minutes locked.
create or replace function mapmate_code_login(p_email text, p_code text, p_password text default null, p_ua text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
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
end $$;

-- the admin's "first-time setup" notification says when a person joined by themselves
create or replace function mapmate_setup_password(p_pwset text, p_password text, p_name text default null, p_ua text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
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
  insert into mapmate_notifications(kind, data) values ('first_setup', jsonb_build_object('email', u.email, 'name', u.name, 'role', u.role, 'ua', left(coalesce(p_ua, ''), 300),
    'self', coalesce(u.created_by, '') = 'self-setup'));
  return mapmate__session(u.email, p_ua);
end $$;

-- admin: remove a person (soft remove: no rows are deleted). Their sign-in is wiped, all their sessions end, the account is
-- hidden from Users & access and cannot sign in or set up again until an admin makes it active. Saved Compares stay in history.
create or replace function mapmate_admin_user_remove(p_token uuid, p_email text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a mapmate_users; e text := lower(trim(coalesce(p_email, ''))); u mapmate_users;
begin
  a := mapmate__admin(p_token);
  select * into u from mapmate_users where email = e;
  if u.email is null then raise exception 'MAPMATE_NOT_FOUND'; end if;
  if e = a.email then raise exception 'MAPMATE_SELF: you cannot remove yourself'; end if;
  if u.role = 'admin' then raise exception 'MAPMATE_ADMIN: make this admin a user first, then remove'; end if;
  update mapmate_sessions set ended_at = now(), ended_by = 'removed by ' || a.email where email = e and ended_at is null;
  update mapmate_links set used_at = now() where email = e and used_at is null;
  update mapmate_secrets set totp_secret = null, totp_on = false, totp_last = null, pw_hash = null, failed = 0, locked_until = null, updated_at = now() where email = e;
  update mapmate_users set status = 'removed', updated_at = now(), updated_by = a.email where email = e;
  update mapmate_notifications set seen_by = array_append(seen_by, a.email) where kind in ('reset_request', 'first_setup') and data ->> 'email' = e and not (a.email = any(seen_by));
  return jsonb_build_object('status', 'ok');
end $$;

-- admin settings: allowed domains and the team join code (text settings)
create or replace function mapmate_admin_text_setting(p_token uuid, p_key text, p_value text)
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
  else raise exception 'unknown setting'; end if;
  return jsonb_build_object('status', 'ok');
end $$;

create or replace function mapmate_admin_setting(p_token uuid, p_key text, p_value numeric)
returns void language plpgsql security definer set search_path = public as $$
declare a mapmate_users;
begin
  a := mapmate__admin(p_token);
  if p_key not in ('daily_limit', 'admin_daily_limit', 'fast_daily_limit', 'queue_limit', 'per_user_running', 'wait_start_min', 'wait_done_min', 'session_days', 'max_hotels', 'trust_users', 'trust_ratio', 'self_join_per_hour') then raise exception 'unknown setting'; end if;
  if p_value < 0 or p_value > 1000 or (p_key = 'max_hotels' and (p_value < 2 or p_value > 4)) or (p_key in ('trust_users', 'per_user_running', 'session_days') and p_value < 1) then raise exception 'MAPMATE_RANGE: value out of range'; end if;
  update mapmate_settings set value = to_jsonb(p_value), updated_by = a.email, updated_at = now() where key = p_key;
end $$;

-- Users & access: who joined by themselves, whether the setup is finished
create or replace function mapmate_admin_users(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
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
end $$;

-- the team join code is shown to admins only
create or replace function mapmate_me(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u mapmate_users; used int; lim int; fused int;
begin
  u := mapmate__me(p_token);
  select count(*) into used from mapmate_compares where email = u.email and kind = 'audit' and created_at >= mapmate__today_ist();
  select count(*) into fused from mapmate_compares where email = u.email and kind = 'free' and reason = 'fast' and created_at >= mapmate__today_ist();
  lim := case when u.role = 'admin' then mapmate__setting('admin_daily_limit', 30) else mapmate__setting('daily_limit', 10) end;
  return jsonb_build_object('email', u.email, 'name', u.name, 'role', u.role, 'used_today', used, 'daily_limit', lim,
    'fast_used_today', fused, 'fast_limit', mapmate__setting('fast_daily_limit', 200),
    'settings', (select jsonb_object_agg(key, value) from mapmate_settings where u.role = 'admin' or key <> 'join_code'),
    'unseen', case when u.role = 'admin' then (select count(*) from mapmate_notifications where not (u.email = any(seen_by))) else 0 end);
end $$;

-- admins in this migration: Vishal (already admin) and Pratiksha. Mayur is added later from the admin page.
update mapmate_users set role = 'admin', updated_at = now(), updated_by = 'MapMate setup (16 Dec)' where email = 'dawadi.pratiksha@vervotech.com' and role <> 'admin';
