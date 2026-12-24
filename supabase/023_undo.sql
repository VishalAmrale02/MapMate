-- Undo for 023: nobody can call the new reset functions any more. Nothing is deleted, and nothing older was changed by 023.
-- Sign-ins that people already reset stay as they are (their new password and authenticator keep working).
revoke execute on function public.mapmate_reset_start(text, text, text, text), public.mapmate_reset_confirm(text, text),
  public.mapmate_reset_finish(text, text, text), public.mapmate_admin_reset_code(uuid, text) from public, anon, authenticated;
