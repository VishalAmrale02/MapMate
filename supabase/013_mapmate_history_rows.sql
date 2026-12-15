-- MapMate 013: History also returns the full hotel rows (UnicaId, supplier, supplier ID, coordinates of pasted rows). MapMate function only.
create or replace function public.mapmate_history(p_token uuid, p_q text, p_hidden boolean, p_all boolean, p_limit integer)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users;
begin
  u := mapmate__me(p_token);
  if p_all and u.role <> 'admin' then raise exception 'MAPMATE_NOT_ALLOWED'; end if;
  return coalesce((select jsonb_agg(x order by x.created_at desc) from (
    select id, created_at, email, name, mode, kind, status, reason, hidden, verdicts, previous_of,
      (select jsonb_agg(h ->> 'HotelName') from jsonb_array_elements(hotels) h) hotels,
      (select jsonb_agg(h ->> 'CityName') from jsonb_array_elements(hotels) h) cities,
      hotels hotels_full
    from mapmate_compares
    where deleted_at is null and (p_all or email = u.email) and (coalesce(p_hidden, false) or not hidden)
      and (coalesce(p_q, '') = '' or search like '%' || lower(p_q) || '%' or (p_all and (email ilike '%' || p_q || '%' or name ilike '%' || p_q || '%')))
    order by created_at desc limit least(coalesce(p_limit, 200), 1000)) x), '[]');
end $$;
