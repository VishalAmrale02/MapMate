-- 15 Dec (user's decision): one simple password rule for everyone who has a password (today: admins).
-- At least 8 characters; names, email words, years and numbers are allowed; only a short list of the most common passwords is refused.
create or replace function public.mapmate__pw_problem(p text, p_email text, p_name text) returns text language plpgsql immutable set search_path = '' as $$
begin
  if length(coalesce(p, '')) < 8 then return 'too_short'; end if;
  if lower(p) in ('password', 'password1', 'password123', 'passw0rd', '12345678', '123456789', '1234567890', '87654321', '11111111', '00000000', 'qwerty123', 'qwertyuiop', 'admin123', 'administrator', 'welcome1', 'welcome123', 'iloveyou', 'abc12345', 'abcd1234', 'letmein1', 'mapmate1', 'mapmate123', 'vervotech', 'vervotech1', 'vervotech123') then return 'too_common'; end if;
  return null;
end $$;
