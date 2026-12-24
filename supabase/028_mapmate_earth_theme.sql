-- MapMate 028 (24 Dec 2026): allow the new theme name 'earth' (3D Earth) to be saved, for a person and as the team theme.
-- Changes one small MapMate function: the list of allowed theme names. No DROP, DELETE or TRUNCATE; no table or row is touched.
-- Undo: 028_undo.sql.
create or replace function public.mapmate__theme_ok(p text) returns boolean language sql immutable set search_path = public as $$
  select coalesce(p in ('indigo', 'clean', 'ocean', 'sunny', 'plum', 'dark', 'earth'), false) $$;
