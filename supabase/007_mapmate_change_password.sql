-- Change my own password (signed in): current password + (if this person uses it) the app code. No redeploy needed.
create or replace function public.mapmate_change_password(p_token uuid, p_old text, p_new text, p_code text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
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
end $$;
grant execute on function public.mapmate_change_password(uuid, text, text, text) to anon, authenticated;

