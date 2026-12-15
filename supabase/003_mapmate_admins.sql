-- starting admins: Pratiksha and Vishal, copied from the audit portal's own admin list (same work emails).
-- Mayur is added later in Users & access once his email is confirmed.
insert into public.mapmate_users(email, name, role, status, created_by)
select lower(email), name, 'admin', 'active', 'setup (from audit portal admins)'
from public.portal_users where role = 'admin' and status = 'active' and (name ilike 'Pratiksha %' or name ilike 'Vishal %')
on conflict (email) do nothing;
