-- Undo for 024: puts back mapmate_reset_start exactly as 023 made it, and closes the new log function. Nothing is deleted.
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
revoke execute on function public.mapmate_admin_resets(uuid) from public, anon, authenticated;
