-- MapMate 026 (24 Dec 2026): everyone signs in with the password AND the 6-digit code. Until now only admins needed both;
-- normal users could use one of them. One function is replaced; the only change is this rule.
-- Nobody is signed out, no table or row changes, no authenticator key is touched. Undo: 026_undo.sql.

-- everyone: password AND code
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
  if pw = '' or code = '' then return jsonb_build_object('status', 'password_and_code_required'); end if;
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
