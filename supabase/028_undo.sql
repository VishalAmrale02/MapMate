-- Undo for 028: the list of theme names as it was in 027. A saved 'earth' stays saved and does no harm.
create or replace function public.mapmate__theme_ok(p text) returns boolean language sql immutable set search_path = public as $$
  select coalesce(p in ('indigo', 'clean', 'ocean', 'sunny', 'plum', 'dark'), false) $$;
