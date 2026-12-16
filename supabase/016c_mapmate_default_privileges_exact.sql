-- 016c (16 Dec, user approved): put the default for new functions in public back exactly as before 016.
alter default privileges in schema public revoke execute on functions from public;
