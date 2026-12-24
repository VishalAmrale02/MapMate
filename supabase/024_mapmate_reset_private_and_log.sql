-- MapMate 024 (24 Dec 2026): the reset does not reveal whether an email exists, and admins get a log of all resets.
-- 1. mapmate_reset_start (made by 023) is replaced: unknown, blocked, locked and not-set-up emails, and admins who give only
--    one of the two proofs, all get the same answer ("wrong") in about the same time. The proof rules themselves do not change.
-- 2. New read-only function mapmate_admin_resets for the admin page "Sign-ins".
-- The sign-in functions, tables and rows are not changed when this runs. No DROP, DELETE or TRUNCATE. Undo: 024_backup_before.sql.

create or replace function public.mapmate_reset_start(p_email text, p_password text default null, p_code text default null, p_reset_code text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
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
end $$;

-- admins: the last 200 reset codes given and new QR codes shown, and how each one ended (no codes or keys are returned)
create or replace function public.mapmate_admin_resets(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform mapmate__admin(p_token);
  return coalesce((select jsonb_agg(jsonb_build_object('created_at', r.created_at, 'email', r.email, 'name', u.name, 'kind', r.kind, 'proof', r.proof, 'by', r.created_by, 'used_at', r.used_at,
      'state', case when r.used_at is not null and exists (select 1 from mapmate_notifications n where n.kind = 'self_reset' and n.data ->> 'email' = r.email and n.created_at = r.used_at)
                 and (r.kind = 'setup' or exists (select 1 from mapmate_resets x where x.approval_hash = r.token_hash and x.used_at = r.used_at)) then 'finished'
               when r.used_at is not null then 'replaced' when r.expires_at <= now() then 'expired' else 'open' end) order by r.created_at desc)
    from (select * from mapmate_resets order by created_at desc limit 200) r join mapmate_users u on u.email = r.email), '[]');
end $$;
grant execute on function public.mapmate_admin_resets(uuid) to anon, authenticated;
