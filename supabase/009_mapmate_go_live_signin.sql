-- APPLY ONLY WHEN THE NEW SIGN-IN IS APPROVED AND MERGED.
-- 1-year session on the browser, renewed on every visit (mapmate__me extends it), and the old email-code sign-in is switched off
-- (it used Supabase's built-in email: the "email rate limit exceeded" error).
update public.mapmate_settings set value = '365' where key = 'session_days';
revoke execute on function public.mapmate_login(text, text) from public, anon, authenticated;
