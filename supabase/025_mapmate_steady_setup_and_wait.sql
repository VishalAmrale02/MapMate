-- MapMate 025 (24 Dec 2026): steady QR codes, 15 free tries and then a 15 minute wait, and a log of failed tries.
-- 1. Every first-time QR code keeps its own key until it is confirmed or 20 minutes pass. Pressing Proceed again, refreshing,
--    or someone else typing the same email no longer breaks a QR code that was already scanned.
-- 2. mapmate_setup_resume shows the SAME QR code again to the browser that started the setup (it holds a secret token).
-- 3. Wrong tries are counted per account + network address (IP). After 15 wrong tries: a 15 minute wait that ends by itself.
--    Safeguard: addresses that never signed in to an account share 60 wrong tries per hour for that account.
-- 4. Failed tries are saved with the real reason, for admins only. Admins can clear a wait.
-- MapMate tables and functions only. No DROP, DELETE or TRUNCATE; every UPDATE has a WHERE. Undo: 025_undo.sql.

alter table public.mapmate_links add column if not exists totp_new bytea;   -- first-time setup: the key of this QR code

create table if not exists public.mapmate_signin_tries (   -- the log: failed tries (with the reason) and successful sign-ins
  id bigserial primary key, at timestamptz not null default now(), email text not null, ip text not null,
  ok boolean not null, step text not null, reason text);
create index if not exists mapmate_signin_tries_email on public.mapmate_signin_tries(email, ip, at);
create index if not exists mapmate_signin_tries_at on public.mapmate_signin_tries(at);
create table if not exists public.mapmate_signin_waits (   -- the counters; ip '*' = all unfamiliar addresses together
  email text not null, ip text not null, failed int not null default 0, since timestamptz not null default now(),
  wait_until timestamptz, primary key (email, ip));
alter table public.mapmate_signin_tries enable row level security;   -- no policies: only the functions below can read them
alter table public.mapmate_signin_waits enable row level security;
revoke all on public.mapmate_signin_tries, public.mapmate_signin_waits from anon, authenticated;

create or replace function public.mapmate__ip() returns text language plpgsql stable set search_path = public as $$
declare h json; x text;
begin
  h := nullif(current_setting('request.headers', true), '')::json;
  x := btrim(split_part(coalesce(h ->> 'x-forwarded-for', h ->> 'cf-connecting-ip', ''), ',', 1));
  return case when x ~ '^[0-9a-fA-F:.]{3,45}$' then lower(x) else 'unknown' end;
exception when others then return 'unknown';
end $$;

-- the wait answer for this account and address, or null when there is no wait
create or replace function public.mapmate__wait(p_email text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare w timestamptz; me text := mapmate__ip();
begin
  select max(wait_until) into w from mapmate_signin_waits where email = p_email and wait_until > now()
    and (ip = me or (ip = '*' and not exists (select 1 from mapmate_signin_tries t where t.email = p_email and t.ip = me and t.ok)));
  if w is null then return null; end if;
  return jsonb_build_object('status', 'wait', 'minutes', greatest(1, ceil(extract(epoch from w - now()) / 60))::int);
end $$;

-- one wrong try: save the reason, count it. Returns the wait answer after the 15th wrong try, otherwise the given answer.
create or replace function public.mapmate__bad(p_email text, p_step text, p_reason text, p_answer jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me text := mapmate__ip(); e text := left(p_email, 120);
begin
  insert into mapmate_signin_tries(email, ip, ok, step, reason) values (e, me, false, p_step, p_reason);
  insert into mapmate_signin_waits as w (email, ip, failed) values (e, me, 1)
    on conflict (email, ip) do update set
      failed = case when w.wait_until <= now() then 1 else w.failed + 1 end,
      since = case when w.wait_until <= now() then now() else w.since end,
      wait_until = case when w.wait_until <= now() then null when w.failed + 1 >= 15 then coalesce(w.wait_until, now() + interval '15 minutes') else null end;
  if not exists (select 1 from mapmate_signin_tries t where t.email = e and t.ip = me and t.ok) then
    insert into mapmate_signin_waits as w (email, ip, failed) values (e, '*', 1)
      on conflict (email, ip) do update set
        failed = case when w.wait_until <= now() or w.since < now() - interval '1 hour' then 1 else w.failed + 1 end,
        since = case when w.wait_until <= now() or w.since < now() - interval '1 hour' then now() else w.since end,
        wait_until = case when w.wait_until <= now() or (w.wait_until is null and w.since < now() - interval '1 hour') then null
                          when w.failed + 1 >= 60 then coalesce(w.wait_until, now() + interval '15 minutes') else null end;
  end if;
  return coalesce(mapmate__wait(e), p_answer);
end $$;

-- after a success: this address starts again at zero for this account
create or replace function public.mapmate__good(p_email text) returns void
language sql security definer set search_path = public as $$
  update mapmate_signin_waits set failed = 0, wait_until = null, since = now() where email = p_email and ip = mapmate__ip();
$$;

-- why a code is refused, for the log only: ok | used | clock <seconds> | no
create or replace function public.mapmate__code_why(p_secret bytea, p_last bigint, p_code text) returns text
language plpgsql stable set search_path = public as $$
declare st bigint := floor(extract(epoch from now()) / 30)::bigint; k int;
begin
  if p_secret is null or coalesce(p_code, '') !~ '^\d{6}$' then return 'no'; end if;
  for k in -1 .. 1 loop if mapmate__totp(p_secret, st + k) = p_code then return case when p_last is null or st + k > p_last then 'ok' else 'used' end; end if; end loop;
  for k in 2 .. 20 loop
    if mapmate__totp(p_secret, st - k) = p_code then return 'clock -' || k * 30; end if;
    if mapmate__totp(p_secret, st + k) = p_code then return 'clock +' || k * 30; end if;
  end loop;
  return 'no';
end $$;
create or replace function public.mapmate__why_text(p_why text) returns text language sql immutable set search_path = public as $$
  select case when p_why = 'used' then 'This code was already used once' when p_why like 'clock%' then 'Old code, or the phone clock is off by about ' || substr(p_why, 7) || ' seconds'
    else 'The code does not belong to this account''s MapMate entry' end
$$;

revoke execute on function public.mapmate__ip(), public.mapmate__wait(text), public.mapmate__bad(text, text, text, jsonb), public.mapmate__good(text),
  public.mapmate__code_why(bytea, bigint, text), public.mapmate__why_text(text) from public, anon, authenticated;

-- every successful sign-in is logged and resets the counter of its address
create or replace function public.mapmate__session(p_email text, p_ua text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u mapmate_users; t uuid;
begin
  update mapmate_users set last_login = now() where email = p_email returning * into u;
  insert into mapmate_sessions(email, expires_at, user_agent)
    values (p_email, now() + make_interval(days => mapmate__setting('session_days', 90)::int), left(p_ua, 300)) returning token into t;
  insert into mapmate_signin_tries(email, ip, ok, step) values (p_email, mapmate__ip(), true, 'Signed in');
  perform mapmate__good(p_email);
  return jsonb_build_object('status', 'ok', 'token', t, 'email', u.email, 'name', u.name, 'role', u.role);
end $$;

-- email -> what comes next. A first-time setup gets its own key, kept with its own token
create or replace function public.mapmate_signin_join(p_email text, p_join text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, ''))); u mapmate_users; s mapmate_secrets; jc text;
  raw text := encode(extensions.gen_random_bytes(24), 'hex'); sec bytea := extensions.gen_random_bytes(20);
begin
  select * into u from mapmate_users where email = e;
  if u.email is null then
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
  if coalesce(s.totp_on, false) and s.pw_hash is not null then return jsonb_build_object('status', 'signin', 'email', e, 'admin', u.role = 'admin'); end if;
  if coalesce(s.totp_on, false) then return jsonb_build_object('status', 'need_password', 'email', e); end if;
  if (select count(*) from mapmate_links where email = e and kind = 'mfa' and created_at > now() - interval '1 hour') >= 30 then
    return jsonb_build_object('status', 'too_many');
  end if;
  insert into mapmate_secrets(email) values (e) on conflict (email) do nothing;
  insert into mapmate_links(token_hash, email, kind, created_by, expires_at, totp_new) values (mapmate__sha(raw), e, 'mfa', 'first-time setup', now() + interval '20 minutes', sec);
  return jsonb_build_object('status', 'setup', 'setup_token', raw, 'secret', mapmate__b32(sec), 'email', e, 'name', u.name, 'role', u.role);
end $$;

-- the same QR code again, only for the browser that holds the token of this setup
create or replace function public.mapmate_setup_resume(p_setup text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare h text := mapmate__sha(coalesce(p_setup, '')); l mapmate_links; r mapmate_resets; nm text;
begin
  select * into l from mapmate_links where token_hash = h and kind = 'mfa' and totp_new is not null;
  if l.token_hash is not null then
    if l.used_at is not null then return jsonb_build_object('status', 'replaced'); end if;
    if l.expires_at <= now() then return jsonb_build_object('status', 'expired'); end if;
    if not exists (select 1 from mapmate_users where email = l.email and status = 'active') then return jsonb_build_object('status', 'expired'); end if;
    select name into nm from mapmate_users where email = l.email;
    return jsonb_build_object('status', 'setup', 'reset', false, 'setup_token', p_setup, 'secret', mapmate__b32(l.totp_new), 'email', l.email, 'name', nm);
  end if;
  select * into r from mapmate_resets where token_hash = h and kind = 'setup';
  if r.token_hash is null or r.expires_at <= now() then return jsonb_build_object('status', 'expired'); end if;
  if r.used_at is not null then return jsonb_build_object('status', 'replaced'); end if;
  select name into nm from mapmate_users where email = r.email and status = 'active';
  if not found then return jsonb_build_object('status', 'expired'); end if;
  return jsonb_build_object('status', case when r.confirmed_at is null then 'setup' else 'confirmed' end, 'reset', true, 'setup_token', p_setup, 'secret', mapmate__b32(r.totp_new), 'email', r.email, 'name', nm);
end $$;

-- first-time setup: the first code proves the QR was scanned. The key of THIS QR code becomes the account's key.
create or replace function public.mapmate_setup_confirm(p_setup text, p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l mapmate_links; s mapmate_secrets; w jsonb; k int; st bigint := floor(extract(epoch from now()) / 30)::bigint; hit bigint; sec bytea; why text;
  code text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g'); raw text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  select * into l from mapmate_links where token_hash = mapmate__sha(coalesce(p_setup, '')) and kind = 'mfa';
  if l.token_hash is null then return jsonb_build_object('status', 'expired'); end if;
  select * into s from mapmate_secrets where email = l.email for update;   -- one setup can finish at a time
  select * into l from mapmate_links where token_hash = l.token_hash;
  if l.used_at is not null or coalesce(s.totp_on, false) then return jsonb_build_object('status', 'replaced'); end if;
  if l.expires_at <= now() then return jsonb_build_object('status', 'expired'); end if;
  w := mapmate__wait(l.email); if w is not null then return w; end if;
  sec := coalesce(l.totp_new, s.totp_secret);   -- a setup started before this change used the account's pending key
  for k in -1 .. 1 loop if sec is not null and mapmate__totp(sec, st + k) = code then hit := st + k; exit; end if; end loop;
  if hit is null then
    why := mapmate__code_why(sec, null, code);
    if why = 'no' and exists (select 1 from mapmate_links o where o.email = l.email and o.kind = 'mfa' and o.token_hash <> l.token_hash and o.totp_new is not null
         and o.created_at > now() - interval '1 day' and mapmate__code_why(o.totp_new, null, code) <> 'no') then why := 'other'; end if;
    return mapmate__bad(l.email, 'First-time setup', case why when 'other' then 'The code belongs to another MapMate QR code made for this account' when 'no' then 'The code does not belong to the QR code on the page'
      else mapmate__why_text(why) end, jsonb_build_object('status', 'wrong_code'));
  end if;
  update mapmate_secrets set totp_secret = sec, totp_on = true, totp_last = hit, failed = 0, locked_until = null where email = l.email;
  update mapmate_links set used_at = now() where email = l.email and kind in ('mfa', 'pwset') and used_at is null;
  update mapmate_links set used_at = now() where token_hash = l.link_ref;
  insert into mapmate_links(token_hash, email, kind, created_by, expires_at) values (mapmate__sha(raw), l.email, 'pwset', 'first-time setup', now() + interval '15 minutes');
  perform mapmate__good(l.email);
  return jsonb_build_object('status', 'ok', 'pwset', raw, 'email', l.email);
end $$;

-- app set up, no password yet: a fresh code -> choose the password
create or replace function public.mapmate_setup_code(p_email text, p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, ''))); s mapmate_secrets; w jsonb; raw text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  select * into s from mapmate_secrets where email = e;
  if s.email is null or not s.totp_on or s.pw_hash is not null or not exists (select 1 from mapmate_users where email = e and status = 'active') then return jsonb_build_object('status', 'expired'); end if;
  w := mapmate__wait(e); if w is not null then return w; end if;
  if mapmate__totp_check(e, p_code, false) is null then
    return mapmate__bad(e, 'First-time setup', mapmate__why_text(mapmate__code_why(s.totp_secret, s.totp_last, p_code)), jsonb_build_object('status', 'wrong_code')); end if;
  update mapmate_links set used_at = now() where email = e and kind = 'pwset' and used_at is null;
  insert into mapmate_links(token_hash, email, kind, created_by, expires_at) values (mapmate__sha(raw), e, 'pwset', 'first-time setup', now() + interval '15 minutes');
  perform mapmate__good(e);
  return jsonb_build_object('status', 'ok', 'pwset', raw, 'email', e);
end $$;

-- users: password OR code; admins: password AND code (unchanged)
create or replace function public.mapmate_code_login(p_email text, p_code text, p_password text default null, p_ua text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, ''))); u mapmate_users; s mapmate_secrets; w jsonb; why text; badpw boolean; bad text;
  pw text := coalesce(p_password, ''); code text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g'); adm boolean;
begin
  select * into u from mapmate_users where email = e;
  select * into s from mapmate_secrets where email = e;
  if u.email is null or u.status <> 'active' or s.email is null or not s.totp_on or s.pw_hash is null then return jsonb_build_object('status', 'not_set_up'); end if;
  w := mapmate__wait(e); if w is not null then return w; end if;
  adm := u.role = 'admin';
  if adm and (pw = '' or code = '') then return jsonb_build_object('status', 'password_and_code_required'); end if;
  if not adm and pw = '' and code = '' then return jsonb_build_object('status', 'password_or_code_required'); end if;
  badpw := pw <> '' and extensions.crypt(pw, s.pw_hash) <> s.pw_hash;
  if badpw then
    why := case when code <> '' then mapmate__code_why(s.totp_secret, s.totp_last, code) end;
    bad := 'Wrong password' || case when why is null then '' when why = 'ok' then ' (the code was right)' else ', and the code: ' || lower(mapmate__why_text(why)) end;
  elsif code <> '' and mapmate__totp_check(e, code, false) is null then
    bad := case when pw <> '' then 'The password was right. ' else '' end || mapmate__why_text(mapmate__code_why(s.totp_secret, s.totp_last, code));
  end if;
  if bad is not null then return mapmate__bad(e, 'Sign in', bad, jsonb_build_object('status', 'wrong', 'admin', adm)); end if;
  return mapmate__session(e, p_ua);
end $$;

-- change my password while signed in: same counting
create or replace function public.mapmate_change_password(p_token uuid, p_old text, p_new text, p_code text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u mapmate_users; s mapmate_secrets; prob text; w jsonb;
begin
  u := mapmate__me(p_token);
  select * into s from mapmate_secrets where email = u.email;
  w := mapmate__wait(u.email); if w is not null then return w; end if;
  if s.pw_hash is null or extensions.crypt(coalesce(p_old, ''), s.pw_hash) <> s.pw_hash then
    return mapmate__bad(u.email, 'Change password', 'Wrong current password', jsonb_build_object('status', 'wrong')); end if;
  if s.totp_on and mapmate__totp_check(u.email, p_code, false) is null then
    return mapmate__bad(u.email, 'Change password', mapmate__why_text(mapmate__code_why(s.totp_secret, s.totp_last, p_code)), jsonb_build_object('status', 'wrong')); end if;
  prob := mapmate__pw_problem(p_new, u.email, u.name); if prob is not null then return jsonb_build_object('status', prob); end if;
  update mapmate_secrets set pw_hash = extensions.crypt(p_new, extensions.gen_salt('bf', 12)), pw_set_at = now(), failed = 0, locked_until = null, updated_at = now() where email = u.email;
  update mapmate_sessions set ended_at = now(), ended_by = 'password changed' where email = u.email and ended_at is null and token <> p_token;
  perform mapmate__good(u.email);
  return jsonb_build_object('status', 'ok');
end $$;

-- reset, step 1: proof -> new QR code. Every email gets the same answers, also during a wait.
create or replace function public.mapmate_reset_start(p_email text, p_password text default null, p_code text default null, p_reset_code text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e text := left(lower(trim(coalesce(p_email, ''))), 120); u mapmate_users; s mapmate_secrets; ok boolean; pf text; ah text; w jsonb; why text;
  pw text := coalesce(p_password, ''); code text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g');
  rc text := upper(regexp_replace(coalesce(p_reset_code, ''), '[^A-Za-z0-9]', '', 'g'));
  raw text := encode(extensions.gen_random_bytes(24), 'hex'); sec bytea := extensions.gen_random_bytes(20); usable boolean; no jsonb := jsonb_build_object('status', 'wrong');
begin
  w := mapmate__wait(e); if w is not null then return w; end if;
  select * into u from mapmate_users where email = e;
  select * into s from mapmate_secrets where email = e for update;   -- one try at a time per account
  usable := u.email is not null and u.status = 'active' and coalesce(s.totp_on, false) and s.pw_hash is not null;
  -- the password work is always done, so the answer takes the same time for an email that does not exist
  ok := pw = '' or extensions.crypt(pw, coalesce(s.pw_hash, extensions.gen_salt('bf', 12))) = coalesce(s.pw_hash, '');
  if not usable then return mapmate__bad(e, 'New QR code', case when u.email is null then 'No MapMate account with this email' when u.status <> 'active' then 'The account is ' || u.status else 'The account is not set up yet' end, no); end if;
  if rc <> '' then
    pf := 'admin_code'; ah := mapmate__sha(e || ':' || rc);
    ok := exists (select 1 from mapmate_resets where token_hash = ah and email = e and kind = 'approval' and used_at is null and expires_at > now());
    if not ok then why := 'Wrong, used or expired admin code'; end if;
  else
    pf := concat_ws('+', case when pw <> '' then 'password' end, case when code <> '' then 'app_code' end);
    if not ok then why := 'Wrong password'; end if;
    if (pw = '' and code = '') or (u.role = 'admin' and (pw = '' or code = '')) then ok := false; why := coalesce(why || '. ', '') || 'Admins need the password and the code'; end if;
    if ok and code <> '' then
      ok := mapmate__totp_check(e, code, false) is not null;
      if not ok then why := mapmate__why_text(mapmate__code_why(s.totp_secret, s.totp_last, code)); end if;
    end if;
  end if;
  if not ok then return mapmate__bad(e, 'New QR code', why, no); end if;
  if (select count(*) from mapmate_resets where email = e and kind = 'setup' and created_at > now() - interval '1 hour') >= 10 then return jsonb_build_object('status', 'too_many'); end if;
  perform mapmate__good(e);
  update mapmate_resets set used_at = now() where email = e and kind = 'setup' and used_at is null;   -- only the newest QR works
  insert into mapmate_resets(token_hash, email, kind, proof, approval_hash, totp_new, created_by, expires_at)
    values (mapmate__sha(raw), e, 'setup', pf, ah, sec, e, now() + interval '20 minutes');
  return jsonb_build_object('status', 'setup', 'setup_token', raw, 'secret', mapmate__b32(sec), 'email', e, 'name', u.name);
end $$;

-- reset, step 2: the first code of the new QR. A wrong code no longer kills the QR code.
create or replace function public.mapmate_reset_confirm(p_setup text, p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r mapmate_resets; s mapmate_secrets; st bigint := floor(extract(epoch from now()) / 30)::bigint; k int; code text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g'); w jsonb; why text;
begin
  select * into r from mapmate_resets where token_hash = mapmate__sha(coalesce(p_setup, '')) and kind = 'setup' for update;
  if r.token_hash is null or r.expires_at <= now() then return jsonb_build_object('status', 'expired'); end if;
  if r.used_at is not null then return jsonb_build_object('status', 'replaced'); end if;
  w := mapmate__wait(r.email); if w is not null then return w; end if;
  for k in -1 .. 1 loop
    if mapmate__totp(r.totp_new, st + k) = code then
      update mapmate_resets set confirmed_at = now(), totp_step = st + k where token_hash = r.token_hash;
      perform mapmate__good(r.email);
      return jsonb_build_object('status', 'ok');
    end if;
  end loop;
  update mapmate_resets set tries = tries + 1 where token_hash = r.token_hash;
  select * into s from mapmate_secrets where email = r.email;
  why := mapmate__code_why(r.totp_new, null, code);
  return mapmate__bad(r.email, 'New QR code', case when why <> 'no' then mapmate__why_text(why)
    when mapmate__code_why(s.totp_secret, null, code) <> 'no' then 'The code belongs to the old MapMate entry, not the new QR code' else 'The code does not belong to the QR code on the page' end, jsonb_build_object('status', 'wrong_code'));
end $$;

-- admins: reset and reset code also clear a wait (only the lines about waits are new)
create or replace function public.mapmate_admin_reset(p_token uuid, p_email text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a mapmate_users; e text := lower(trim(coalesce(p_email, '')));
begin
  a := mapmate__admin(p_token);
  if e = a.email then raise exception 'MAPMATE_SELF: ask another admin to reset your sign-in'; end if;
  if not exists (select 1 from mapmate_users where email = e) then raise exception 'MAPMATE_NOT_FOUND'; end if;
  update mapmate_secrets set pw_hash = null, totp_secret = null, totp_on = false, totp_last = null, failed = 0, locked_until = null, updated_at = now() where email = e;
  update mapmate_links set used_at = now() where email = e and used_at is null;
  update mapmate_sessions set ended_at = now(), ended_by = 'sign-in reset by ' || a.email where email = e and ended_at is null;
  update mapmate_notifications set seen_by = array_append(seen_by, a.email) where kind in ('reset_request', 'first_setup') and data ->> 'email' = e and not (a.email = any(seen_by));
  update mapmate_signin_waits set failed = 0, wait_until = null, since = now() where email = e;
  return jsonb_build_object('status', 'ok');
end $$;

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
  update mapmate_signin_waits set failed = 0, wait_until = null, since = now() where email = e;
  update mapmate_notifications set seen_by = array_append(seen_by, a.email) where kind = 'reset_request' and data ->> 'email' = e and not (a.email = any(seen_by));
  return jsonb_build_object('status', 'ok', 'code', substr(c, 1, 4) || '-' || substr(c, 5, 4), 'expires_at', ex, 'email', e);
end $$;

-- admin: end a wait now
create or replace function public.mapmate_admin_clear_wait(p_token uuid, p_email text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform mapmate__admin(p_token);
  update mapmate_signin_waits set failed = 0, wait_until = null, since = now() where email = lower(trim(coalesce(p_email, '')));
  return jsonb_build_object('status', 'ok');
end $$;

-- admin: the last 300 failed tries with the real reason (no passwords, codes or keys are saved anywhere)
create or replace function public.mapmate_admin_tries(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform mapmate__admin(p_token);
  return coalesce((select jsonb_agg(jsonb_build_object('at', t.at, 'email', t.email, 'name', u.name, 'ip', t.ip, 'step', t.step, 'reason', t.reason) order by t.id desc)
    from (select * from mapmate_signin_tries where not ok order by id desc limit 300) t left join mapmate_users u on u.email = t.email), '[]');
end $$;

create or replace function public.mapmate_admin_users(p_token uuid)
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
      'locked', false,
      'wait_until', (select max(w.wait_until) from mapmate_signin_waits w where w.email = u.email and w.wait_until > now()),
      'link_until', (select max(l.expires_at) from mapmate_links l where l.email = u.email and l.kind in ('invite', 'reset') and l.used_at is null and l.expires_at > now()),
      'needs_pw', true, 'self', coalesce(u.created_by, '') = 'self-setup', 'is_new', u.created_at > now() - interval '7 days')
    order by u.role, u.created_at desc) from mapmate_users u where u.status <> 'removed'), '[]');
end $$;

grant execute on function public.mapmate_setup_resume(text), public.mapmate_admin_clear_wait(uuid, text), public.mapmate_admin_tries(uuid) to anon, authenticated;

-- clear every old lock and old counter now
update public.mapmate_secrets set failed = 0, locked_until = null where failed <> 0 or locked_until is not null;
