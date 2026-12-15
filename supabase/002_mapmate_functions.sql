-- MapMate functions. Every function that the site calls checks the session token (and the role for admin functions)
-- before it reads or writes anything. Helpers named mapmate__* are internal and cannot be called from the browser.

create or replace function public.mapmate__setting(p_key text, p_default numeric) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::numeric from mapmate_settings where key = p_key), p_default)
$$;

-- the signed-in user for a session token; raises when the token is unknown, ended, expired or the user is blocked
create or replace function public.mapmate__me(p_token uuid) returns public.mapmate_users
language plpgsql security definer set search_path = public as $$
declare s mapmate_sessions; u mapmate_users;
begin
  select * into s from mapmate_sessions where token = p_token;
  if s.token is null or s.ended_at is not null or s.expires_at < now() then raise exception 'MAPMATE_SIGNED_OUT'; end if;
  select * into u from mapmate_users where email = s.email;
  if u.email is null or u.status <> 'active' then
    update mapmate_sessions set ended_at = now(), ended_by = 'blocked' where token = p_token;
    raise exception 'MAPMATE_SIGNED_OUT';
  end if;
  if s.last_seen < now() - interval '30 minutes' then   -- sliding session: every visit extends it
    update mapmate_sessions set last_seen = now(),
      expires_at = greatest(expires_at, now() + make_interval(days => mapmate__setting('session_days', 90)::int)) where token = p_token;
  end if;
  return u;
end $$;

create or replace function public.mapmate__admin(p_token uuid) returns public.mapmate_users
language plpgsql security definer set search_path = public as $$
declare u mapmate_users;
begin
  u := mapmate__me(p_token);
  if u.role <> 'admin' then raise exception 'MAPMATE_NOT_ALLOWED'; end if;
  return u;
end $$;

create or replace function public.mapmate__verdict(v text) returns text language sql immutable as $$
  select case v when 'Error' then 'Same' when 'Not an Error' then 'Different' when 'Needs Manual Check' then 'Need Manual Check'
    when 'Same' then 'Same' when 'Different' then 'Different' when 'Need Manual Check' then 'Need Manual Check' else v end
$$;

-- ---------- sign in ----------
create or replace function public.mapmate_can_login(p_email text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from mapmate_users where email = lower(trim(p_email)) and status = 'active')
$$;

-- called right after the email code was verified (Supabase Auth): the email comes from the verified sign-in, never from the browser
create or replace function public.mapmate_login(p_name text, p_user_agent text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text := lower(coalesce(auth.jwt() ->> 'email', '')); u mapmate_users; t uuid;
begin
  if e = '' then raise exception 'MAPMATE_NO_VERIFIED_EMAIL'; end if;
  select * into u from mapmate_users where email = e;
  if u.email is null or u.status <> 'active' then raise exception 'MAPMATE_NOT_INVITED'; end if;
  update mapmate_users set last_login = now(), name = coalesce(nullif(name, ''), nullif(trim(p_name), '')) where email = e returning * into u;
  insert into mapmate_sessions(email, expires_at, user_agent)
    values (e, now() + make_interval(days => mapmate__setting('session_days', 90)::int), left(p_user_agent, 300)) returning token into t;
  return jsonb_build_object('token', t, 'email', u.email, 'name', u.name, 'role', u.role);
end $$;

create or replace function public.mapmate_logout(p_token uuid) returns void
language sql security definer set search_path = public as $$
  update mapmate_sessions set ended_at = now(), ended_by = 'signed out' where token = p_token and ended_at is null
$$;

create or replace function public.mapmate__today_ist() returns timestamptz language sql stable as $$
  select (date_trunc('day', now() at time zone 'Asia/Kolkata')) at time zone 'Asia/Kolkata'
$$;

create or replace function public.mapmate_me(p_token uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u mapmate_users; used int; lim int;
begin
  u := mapmate__me(p_token);
  select count(*) into used from mapmate_compares where email = u.email and kind = 'audit' and created_at >= mapmate__today_ist();
  lim := case when u.role = 'admin' then mapmate__setting('admin_daily_limit', 30) else mapmate__setting('daily_limit', 10) end;
  return jsonb_build_object('email', u.email, 'name', u.name, 'role', u.role, 'used_today', used, 'daily_limit', lim,
    'settings', (select jsonb_object_agg(key, value) from mapmate_settings),
    'unseen', case when u.role = 'admin' then (select count(*) from mapmate_notifications where not (u.email = any(seen_by))) else 0 end);
end $$;

create or replace function public.mapmate_set_name(p_token uuid, p_name text) returns void
language plpgsql security definer set search_path = public as $$
declare u mapmate_users;
begin u := mapmate__me(p_token); update mapmate_users set name = left(trim(p_name), 80) where email = u.email; end $$;

-- ---------- trust: 3 different accounts with the same verdict ----------
create or replace function public.mapmate__trust(p_key text, p_actor text) returns void
language plpgsql security definer set search_path = public as $$
declare pr mapmate_pairs; ns int; nd int; top text; topn int; othern int; users text[]; need int; ratio numeric;
begin
  select * into pr from mapmate_pairs where pair_key = p_key;
  if pr.pair_key is null or pr.state = 'admin' then return; end if;
  need := mapmate__setting('trust_users', 3); ratio := mapmate__setting('trust_ratio', 3);
  select count(*) filter (where verdict = 'Same'), count(*) filter (where verdict = 'Different') into ns, nd
    from mapmate_votes where pair_key = p_key and at > coalesce(pr.trust_reset_at, '-infinity');
  if ns >= nd then top := 'Same'; topn := ns; othern := nd; else top := 'Different'; topn := nd; othern := ns; end if;
  if topn >= need and topn >= ratio * othern then
    select array_agg(email order by at) into users from mapmate_votes where pair_key = p_key and verdict = top and at > coalesce(pr.trust_reset_at, '-infinity');
    if pr.state <> 'trusted' or pr.trusted_verdict is distinct from top then
      update mapmate_pairs set state = 'trusted', trusted_verdict = top, trusted_at = now(), trusted_users = users, updated_at = now() where pair_key = p_key;
      insert into mapmate_notifications(kind, pair_key, data) values ('trusted', p_key,
        jsonb_build_object('verdict', top, 'names', pr.names, 'users', users, 'agree', topn, 'disagree', othern));
    else
      update mapmate_pairs set trusted_users = users, updated_at = now() where pair_key = p_key;
      if othern > 0 and exists (select 1 from mapmate_votes where pair_key = p_key and email = p_actor and verdict <> top) then
        insert into mapmate_notifications(kind, pair_key, data) values ('challenged', p_key,
          jsonb_build_object('verdict', top, 'names', pr.names, 'by', p_actor, 'agree', topn, 'disagree', othern));
      end if;
    end if;
  elsif pr.state = 'trusted' then   -- still shown as trusted, but admins are told it is challenged
    insert into mapmate_notifications(kind, pair_key, data) values ('challenged', p_key,
      jsonb_build_object('verdict', pr.trusted_verdict, 'names', pr.names, 'by', p_actor, 'agree', topn, 'disagree', othern));
  elsif ns + nd >= need and ns > 0 and nd > 0 and pr.state <> 'disagree' then
    update mapmate_pairs set state = 'disagree', updated_at = now() where pair_key = p_key;
    insert into mapmate_notifications(kind, pair_key, data) values ('disagree', p_key,
      jsonb_build_object('names', pr.names, 'same', ns, 'different', nd));
  end if;
end $$;

create or replace function public.mapmate__vote(p_key text, p_email text, p_verdict text, p_source text, p_compare uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_verdict not in ('Same', 'Different') then return; end if;   -- Need Manual Check never counts
  insert into mapmate_votes(pair_key, email, verdict, source, compare_id, at) values (p_key, p_email, p_verdict, p_source, p_compare, now())
    on conflict (pair_key, email) do update set verdict = excluded.verdict, source = excluded.source, compare_id = excluded.compare_id, at = now();
  perform mapmate__trust(p_key, p_email);
end $$;

create or replace function public.mapmate__pair_state(p_key text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('key', pair_key, 'state', state, 'trusted_verdict', trusted_verdict, 'trusted_at', trusted_at,
    'trusted_users', (select jsonb_agg(jsonb_build_object('email', x, 'name', (select name from mapmate_users where email = x))) from unnest(trusted_users) x),
    'admin_verdict', admin_verdict, 'admin_by', admin_by, 'admin_at', admin_at,
    'votes', (select jsonb_agg(jsonb_build_object('verdict', v.verdict, 'name', coalesce(mu.name, v.email), 'at', v.at, 'source', v.source) order by v.at)
              from mapmate_votes v left join mapmate_users mu on mu.email = v.email where v.pair_key = p.pair_key))
  from mapmate_pairs p where pair_key = p_key
$$;

-- the saved earlier result of a pair: exact key first, then a close match (small spelling differences), either order
-- small spelling differences: true when two cleaned names/addresses are close (numbers in them must stay the same)
create or replace function public.mapmate__close(a text, b text, p_sim numeric) returns boolean
language plpgsql immutable security definer set search_path = public, extensions as $$
declare da text; db text; la int; lb int; i int; j int; prev int[]; cur int[]; cost int; lim int;
begin
  a := coalesce(a, ''); b := coalesce(b, '');
  if a = b then return true; end if;
  if a = '' or b = '' then return false; end if;
  da := regexp_replace(a, '\D', '', 'g'); db := regexp_replace(b, '\D', '', 'g');
  -- names and cities: the numbers must be the same; addresses (p_sim < 0.8): one may add a postcode after the house number
  if da <> db and (p_sim >= 0.8 or not (da like db || '%' or db like da || '%')) then return false; end if;
  if similarity(a, b) >= p_sim then return true; end if;
  la := length(a); lb := length(b);
  lim := greatest(1, least(3, greatest(la, lb) / 8));
  if abs(la - lb) > lim or greatest(la, lb) > 200 then return false; end if;
  prev := array(select generate_series(0, lb));
  for i in 1..la loop
    cur := array[i];
    for j in 1..lb loop
      cost := case when substr(a, i, 1) = substr(b, j, 1) then 0 else 1 end;
      cur := cur || least(prev[j + 1] + 1, cur[j] + 1, prev[j] + cost);
    end loop;
    prev := cur;
  end loop;
  return prev[lb + 1] <= lim;
end $$;
revoke all on function public.mapmate__close(text, text, numeric) from public, anon, authenticated;

create or replace function public.mapmate__find_pair(p jsonb) returns text
language plpgsql stable security definer set search_path = public, extensions as $$
declare k text := p ->> 'key'; v_n1 text := p #>> '{n,0}'; v_n2 text := p #>> '{n,1}'; v_c1 text := p #>> '{c,0}'; v_c2 text := p #>> '{c,1}';
  v_a1 text := coalesce(p #>> '{a,0}', ''); v_a2 text := coalesce(p #>> '{a,1}', ''); hit text;
begin
  if exists (select 1 from mapmate_pairs where pair_key = k and last_result is not null) then return k; end if;
  select pair_key into hit from (
    select pair_key, greatest(
        case when mapmate__close(v_c1, x.c1, 0.8) and mapmate__close(v_c2, x.c2, 0.8) and mapmate__close(v_n1, x.n1, 0.85) and mapmate__close(v_n2, x.n2, 0.85)
              and (v_a1 = '' or x.a1 = '' or mapmate__close(v_a1, x.a1, 0.6)) and (v_a2 = '' or x.a2 = '' or mapmate__close(v_a2, x.a2, 0.6))
             then similarity(v_n1, x.n1) + similarity(v_n2, x.n2) else 0 end,
        case when mapmate__close(v_c1, x.c2, 0.8) and mapmate__close(v_c2, x.c1, 0.8) and mapmate__close(v_n1, x.n2, 0.85) and mapmate__close(v_n2, x.n1, 0.85)
              and (v_a1 = '' or x.a2 = '' or mapmate__close(v_a1, x.a2, 0.6)) and (v_a2 = '' or x.a1 = '' or mapmate__close(v_a2, x.a1, 0.6))
             then similarity(v_n1, x.n2) + similarity(v_n2, x.n1) else 0 end) sc
    from mapmate_pairs x where x.last_result is not null and (x.n1 % v_n1 or x.n2 % v_n1 or x.n1 % v_n2 or x.n2 % v_n2)) q
  where sc > 0 order by sc desc limit 1;
  return hit;
end $$;
revoke all on function public.mapmate__find_pair(jsonb) from public, anon, authenticated;

-- ---------- Compare ----------
-- p_pairs: [{i, j, key, n:[name1,name2], c:[city1,city2], a:[addr1,addr2], names:[..]}] built by the site with the Compare tab's own name cleaning
create or replace function public.mapmate_start(p_token uuid, p_mode text, p_hotels jsonb, p_raw jsonb, p_pairs jsonb, p_force boolean, p_previous_of uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare u mapmate_users; keys text[]; found text[] := '{}'; prev jsonb := '[]'; pp jsonb; fk text; pr mapmate_pairs; v_id uuid := gen_random_uuid();
  used int; lim int; waiting int; mine int; reason text; all_found boolean := true; srch text; maxh int; job uuid := gen_random_uuid();
begin
  u := mapmate__me(p_token);
  if p_mode not in ('dup', 'rej') then raise exception 'bad mode'; end if;
  maxh := mapmate__setting('max_hotels', 4);
  if jsonb_array_length(p_hotels) < 2 or jsonb_array_length(p_hotels) > maxh then raise exception 'MAPMATE_HOTELS: 2 to % hotels', maxh; end if;
  select array_agg(x ->> 'key' order by o) into keys from jsonb_array_elements(p_pairs) with ordinality t(x, o);
  srch := lower((select string_agg(coalesce(h ->> 'HotelName', '') || ' ' || coalesce(h ->> 'CityName', ''), ' | ') from jsonb_array_elements(p_hotels) h));
  for pp in select x from jsonb_array_elements(p_pairs) x loop
    fk := mapmate__find_pair(pp);
    if fk is null then all_found := false; prev := prev || 'null'::jsonb;
    else
      select * into pr from mapmate_pairs where pair_key = fk;
      prev := prev || jsonb_build_array(pr.last_result || jsonb_build_object('pair_key', fk, 'state', mapmate__pair_state(fk)));
    end if;
  end loop;
  -- same pair(s) again: the saved result at once, no AI run
  if all_found and not coalesce(p_force, false) then
    insert into mapmate_compares(id, email, name, mode, hotels, raw, pair_keys, pairs, kind, status, reason, verdicts, result, previous, finished_at, search)
    values (v_id, u.email, u.name, p_mode, p_hotels, p_raw, keys, p_pairs, 'reused', 'reused', 'Compared before: saved result shown, no new research',
      (select jsonb_agg(jsonb_build_object('pair', o - 1, 'verdict', x ->> 'verdict', 'confidence', x ->> 'confidence', 'source', 'saved')) from jsonb_array_elements(prev) with ordinality t(x, o)),
      null, prev, now(), srch);
    return jsonb_build_object('ok', true, 'reused', true, 'compare', (select to_jsonb(c) from mapmate_compares c where c.id = v_id));
  end if;
  -- plan protection: daily limit, queue limit, one running Compare per user
  select count(*) into used from mapmate_compares where email = u.email and kind = 'audit' and created_at >= mapmate__today_ist();
  lim := case when u.role = 'admin' then mapmate__setting('admin_daily_limit', 30) else mapmate__setting('daily_limit', 10) end;
  select count(*) into waiting from mapmate_compares c join audit_jobs j on j.id = c.job_id where c.status in ('queued', 'running') and j.status in ('queued', 'processing') and c.created_at > now() - interval '1 hour';
  select count(*) into mine from mapmate_compares c join audit_jobs j on j.id = c.job_id where c.email = u.email and c.status in ('queued', 'running') and j.status in ('queued', 'processing') and c.created_at > now() - interval '1 hour';
  if used >= lim then reason := 'limit';
  elsif waiting >= mapmate__setting('queue_limit', 4) then reason := 'queue';
  elsif mine >= mapmate__setting('per_user_running', 1) then reason := 'busy';
  end if;
  insert into mapmate_compares(id, email, name, mode, hotels, raw, pair_keys, pairs, kind, status, reason, job_id, previous, previous_of, search, started_at)
  values (v_id, u.email, u.name, p_mode, p_hotels, p_raw, keys, p_pairs, case when reason is null then 'audit' else 'free' end,
    case when reason is null then 'queued' else 'free' end, reason, case when reason is null then job end,
    case when exists (select 1 from jsonb_array_elements(prev) x where x <> 'null'::jsonb) then prev end, p_previous_of, srch, now());
  return jsonb_build_object('ok', reason is null, 'reason', reason, 'used_today', used, 'daily_limit', lim, 'compare_id', v_id,
    'job_id', case when reason is null then job end, 'previous', prev);
end $$;

-- the hidden Compare job for the runner: exactly what the audit portal's Compare tab sends (env "compare", "Compare - ..." file name)
create or replace function public.mapmate_queue(p_token uuid, p_compare uuid, p_path text, p_names text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u mapmate_users; c mapmate_compares; n int;
begin
  u := mapmate__me(p_token);
  select * into c from mapmate_compares where id = p_compare and email = u.email;
  if c.id is null or c.kind <> 'audit' or c.job_id is null then raise exception 'MAPMATE_NOT_FOUND'; end if;
  if p_path <> 'mapmate/' || c.job_id || '/compare.xlsx' then raise exception 'bad path'; end if;
  if exists (select 1 from audit_jobs where id = c.job_id) then return jsonb_build_object('ok', true); end if;
  n := array_length(c.pair_keys, 1);
  insert into audit_jobs(id, file_name, file_type, storage_path, status, env, pairs_total, rows_total, dup_rows, est_minutes, uploaded_by)
  values (c.job_id, 'Compare - ' || left(regexp_replace(p_names, '[\\/:*?"<>|]+', ' ', 'g'), 140) || '.xlsx',
    case when c.mode = 'rej' then 'rejected_duplicate' else 'duplicate_review' end, p_path, 'queued', 'compare', n, n * 2, 'all', 5,
    'MapMate (' || coalesce(u.name, u.email) || ')');
  return jsonb_build_object('ok', true);
end $$;

-- reads the runner's result from the audit tables, saves it in MapMate, and counts the votes (idempotent)
create or replace function public.mapmate_finish(p_token uuid, p_compare uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u mapmate_users; c mapmate_compares; j record; rows jsonb; verd jsonb; pp jsonb; k int := 0; r jsonb; v text; conf text; owner mapmate_users;
begin
  u := mapmate__me(p_token);
  select * into c from mapmate_compares where id = p_compare and (email = u.email or u.role = 'admin');
  if c.id is null then raise exception 'MAPMATE_NOT_FOUND'; end if;
  if c.job_id is null or c.status = 'done' then return to_jsonb(c); end if;
  select status, notes, started_at, processed_at into j from audit_jobs where id = c.job_id;
  if j.status is null then return to_jsonb(c); end if;
  if j.status = 'processing' and c.status = 'queued' then update mapmate_compares set status = 'running' where id = c.id; end if;
  if j.status in ('failed', 'cancelled') then
    update mapmate_compares set status = case when free_result is not null then 'free' else 'failed' end, kind = 'free',
      reason = coalesce(reason, 'failed'), finished_at = now() where id = c.id;
  elsif j.status = 'done' then
    select jsonb_agg(jsonb_build_object('verdict', p.verdict, 'data', p.data) order by p.pair_no) into rows
      from audit_pairs p where p.job_id = c.job_id and not p.provisional;
    select * into owner from mapmate_users where email = c.email;
    verd := '[]';
    for pp in select x from jsonb_array_elements(c.pairs) x loop
      r := rows -> k; v := mapmate__verdict(r ->> 'verdict');
      conf := coalesce(r #>> '{data,confidence}', case when v = 'Need Manual Check' then 'Low'
        when coalesce((r #>> '{data,doubleWeb,count}')::int, 0) >= 2 then 'High' when jsonb_array_length(coalesce(r #> '{data,aka}', '[]')) > 0 then 'Medium' else 'High' end);
      verd := verd || jsonb_build_array(jsonb_build_object('pair', k, 'verdict', v, 'confidence', conf, 'source', 'audit'));
      if r is not null then
        insert into mapmate_pairs(pair_key, n1, n2, c1, c2, a1, a2, names, last_result)
        values (pp ->> 'key', pp #>> '{n,0}', pp #>> '{n,1}', pp #>> '{c,0}', pp #>> '{c,1}', coalesce(pp #>> '{a,0}', ''), coalesce(pp #>> '{a,1}', ''),
          array[pp #>> '{names,0}', pp #>> '{names,1}'],
          jsonb_build_object('verdict', v, 'confidence', conf, 'row', r, 'compare_id', c.id, 'email', c.email, 'name', coalesce(owner.name, c.email), 'at', now(), 'kind', 'audit', 'mode', c.mode,
            'hotels', jsonb_build_array(c.hotels -> ((pp ->> 'i')::int), c.hotels -> ((pp ->> 'j')::int))))
        on conflict (pair_key) do update set last_result = excluded.last_result, names = excluded.names, updated_at = now();
        perform mapmate__vote(pp ->> 'key', c.email, v, 'audit', c.id);
      end if;
      k := k + 1;
    end loop;
    update mapmate_compares set status = 'done', kind = 'audit', result = rows, verdicts = verd, finished_at = coalesce(j.processed_at, now()) where id = c.id;
  end if;
  select * into c from mapmate_compares where id = p_compare;
  return to_jsonb(c) || jsonb_build_object('job', jsonb_build_object('status', j.status, 'notes', j.notes, 'started_at', j.started_at));
end $$;

-- the free check result (when the full audit is not available or too slow); never counts toward trust
create or replace function public.mapmate_free(p_token uuid, p_compare uuid, p_result jsonb, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare u mapmate_users;
begin
  u := mapmate__me(p_token);
  update mapmate_compares set free_result = p_result, reason = coalesce(reason, p_reason),
    -- a full audit that is only slow keeps running (and keeps counting toward the daily limit); its result replaces the free check
    status = case when status = 'done' then status when job_id is not null and status in ('queued', 'running') then status else 'free' end,
    kind = case when status = 'done' or (job_id is not null and status in ('queued', 'running')) then kind else 'free' end,
    verdicts = case when status = 'done' then verdicts else (select jsonb_agg(jsonb_build_object('pair', o - 1, 'verdict', x ->> 'verdict', 'confidence', x ->> 'confidence', 'source', 'free')) from jsonb_array_elements(p_result) with ordinality t(x, o)) end,
    finished_at = coalesce(finished_at, now())
  where id = p_compare and email = u.email;
end $$;

create or replace function public.mapmate_get(p_token uuid, p_compare uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u mapmate_users; c mapmate_compares;
begin
  u := mapmate__me(p_token);
  select * into c from mapmate_compares where id = p_compare and deleted_at is null and (email = u.email or u.role = 'admin');
  if c.id is null then raise exception 'MAPMATE_NOT_FOUND'; end if;
  return to_jsonb(c) || jsonb_build_object('states', (select jsonb_agg(mapmate__pair_state(k)) from unnest(c.pair_keys) k));
end $$;

create or replace function public.mapmate_states(p_token uuid, p_keys text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u mapmate_users;
begin u := mapmate__me(p_token); return coalesce((select jsonb_agg(mapmate__pair_state(k)) from unnest(p_keys) k), '[]'); end $$;

create or replace function public.mapmate_history(p_token uuid, p_q text, p_hidden boolean, p_all boolean, p_limit int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u mapmate_users;
begin
  u := mapmate__me(p_token);
  if p_all and u.role <> 'admin' then raise exception 'MAPMATE_NOT_ALLOWED'; end if;
  return coalesce((select jsonb_agg(x order by x.created_at desc) from (
    select id, created_at, email, name, mode, kind, status, reason, hidden, verdicts, previous_of,
      (select jsonb_agg(h ->> 'HotelName') from jsonb_array_elements(hotels) h) hotels,
      (select jsonb_agg(h ->> 'CityName') from jsonb_array_elements(hotels) h) cities
    from mapmate_compares
    where deleted_at is null and (p_all or email = u.email) and (coalesce(p_hidden, false) or not hidden)
      and (coalesce(p_q, '') = '' or search like '%' || lower(p_q) || '%' or (p_all and (email ilike '%' || p_q || '%' or name ilike '%' || p_q || '%')))
    order by created_at desc limit least(coalesce(p_limit, 200), 1000)) x), '[]');
end $$;

create or replace function public.mapmate_hide(p_token uuid, p_compare uuid, p_hidden boolean) returns void
language plpgsql security definer set search_path = public as $$
declare u mapmate_users;
begin
  u := mapmate__me(p_token);
  update mapmate_compares set hidden = p_hidden where id = p_compare and (email = u.email or u.role = 'admin');
end $$;

create or replace function public.mapmate_delete(p_token uuid, p_compare uuid) returns void
language plpgsql security definer set search_path = public as $$
declare u mapmate_users;
begin
  u := mapmate__admin(p_token);
  update mapmate_compares set deleted_at = now(), deleted_by = u.email where id = p_compare;
end $$;

-- ---------- corrections (one form per pair: verdict, one reason, optional proof link) ----------
create or replace function public.mapmate_correct(p_token uuid, p_compare uuid, p_pair int, p_verdict text, p_reason text, p_links jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u mapmate_users; c mapmate_compares; pp jsonb; v_id uuid;
begin
  u := mapmate__me(p_token);
  if p_verdict not in ('Same', 'Different', 'Need Manual Check') then raise exception 'bad verdict'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'MAPMATE_REASON: please write the reason'; end if;
  select * into c from mapmate_compares where id = p_compare and (email = u.email or u.role = 'admin');
  if c.id is null then raise exception 'MAPMATE_NOT_FOUND'; end if;
  pp := c.pairs -> p_pair; if pp is null then raise exception 'bad pair'; end if;
  insert into mapmate_corrections(compare_id, pair_key, pair_no, names, cities, verdict, reason, links, email, name)
  values (c.id, pp ->> 'key', p_pair, array[pp #>> '{names,0}', pp #>> '{names,1}'], array[c.hotels -> ((pp ->> 'i')::int) ->> 'CityName', c.hotels -> ((pp ->> 'j')::int) ->> 'CityName'],
    p_verdict, left(trim(p_reason), 2000), coalesce(p_links, '[]'), u.email, u.name) returning mapmate_corrections.id into v_id;
  insert into mapmate_pairs(pair_key, n1, n2, c1, c2, a1, a2, names)
  values (pp ->> 'key', pp #>> '{n,0}', pp #>> '{n,1}', pp #>> '{c,0}', pp #>> '{c,1}', coalesce(pp #>> '{a,0}', ''), coalesce(pp #>> '{a,1}', ''), array[pp #>> '{names,0}', pp #>> '{names,1}'])
  on conflict (pair_key) do nothing;
  perform mapmate__vote(pp ->> 'key', u.email, p_verdict, 'correction', c.id);
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.mapmate_corrections_for(p_token uuid, p_keys text[], p_all boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u mapmate_users;
begin
  u := mapmate__me(p_token);
  return coalesce((select jsonb_agg(to_jsonb(x) order by coalesce(x.edited_at, x.created_at) desc) from (
    select * from mapmate_corrections where removed_at is null and (pair_key = any(p_keys) or coalesce(p_all, false))
    order by coalesce(edited_at, created_at) desc limit 300) x), '[]');
end $$;

create or replace function public.mapmate_correction_edit(p_token uuid, p_id uuid, p_verdict text, p_reason text, p_links jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare u mapmate_users; f mapmate_corrections;
begin
  u := mapmate__me(p_token);
  select * into f from mapmate_corrections where id = p_id and removed_at is null and (email = u.email or u.role = 'admin');
  if f.id is null then raise exception 'MAPMATE_NOT_FOUND'; end if;
  if p_verdict not in ('Same', 'Different', 'Need Manual Check') or coalesce(trim(p_reason), '') = '' then raise exception 'MAPMATE_REASON: please write the reason'; end if;
  update mapmate_corrections set verdict = p_verdict, reason = left(trim(p_reason), 2000), links = coalesce(p_links, links), edited_at = now(), edited_by = coalesce(u.name, u.email) where id = p_id;
  if f.email = u.email then perform mapmate__vote(f.pair_key, u.email, p_verdict, 'correction', f.compare_id); end if;
end $$;

create or replace function public.mapmate_correction_undo(p_token uuid, p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare u mapmate_users; f mapmate_corrections;
begin
  u := mapmate__me(p_token);
  select * into f from mapmate_corrections where id = p_id and removed_at is null and (email = u.email or u.role = 'admin');
  if f.id is null then raise exception 'MAPMATE_NOT_FOUND'; end if;
  update mapmate_corrections set removed_at = now(), removed_by = coalesce(u.name, u.email) where id = p_id;
  -- the user's vote goes back to their last audit result for the pair (if any)
  delete from mapmate_votes where pair_key = f.pair_key and email = f.email and source = 'correction';
  insert into mapmate_votes(pair_key, email, verdict, source, compare_id, at)
    select f.pair_key, f.email, v ->> 'verdict', 'audit', c.id, c.finished_at
    from mapmate_compares c, jsonb_array_elements(c.verdicts) v
    where c.email = f.email and c.kind = 'audit' and c.status = 'done' and c.deleted_at is null
      and c.pair_keys[(v ->> 'pair')::int + 1] = f.pair_key and v ->> 'verdict' in ('Same', 'Different')
    order by c.finished_at desc limit 1
  on conflict do nothing;
  perform mapmate__trust(f.pair_key, f.email);
end $$;

-- ---------- feedback ----------
create or replace function public.mapmate_feedback_send(p_token uuid, p_text text, p_compare uuid) returns void
language plpgsql security definer set search_path = public as $$
declare u mapmate_users;
begin
  u := mapmate__me(p_token);
  if coalesce(trim(p_text), '') = '' then raise exception 'MAPMATE_REASON: please write your feedback'; end if;
  insert into mapmate_feedback(email, name, text, compare_id) values (u.email, u.name, left(trim(p_text), 4000), p_compare);
end $$;

-- ---------- admin ----------
create or replace function public.mapmate_admin_users(p_token uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a mapmate_users;
begin
  a := mapmate__admin(p_token);
  return coalesce((select jsonb_agg(to_jsonb(u) || jsonb_build_object(
      'compares', (select count(*) from mapmate_compares c where c.email = u.email and c.deleted_at is null),
      'today', (select count(*) from mapmate_compares c where c.email = u.email and c.kind = 'audit' and c.created_at >= mapmate__today_ist()),
      'sessions', (select count(*) from mapmate_sessions s where s.email = u.email and s.ended_at is null and s.expires_at > now()))
    order by u.role, u.name nulls last, u.email) from mapmate_users u where u.status <> 'removed'), '[]');
end $$;

create or replace function public.mapmate_admin_user_set(p_token uuid, p_email text, p_name text, p_role text, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare a mapmate_users; e text := lower(trim(p_email));
begin
  a := mapmate__admin(p_token);
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'MAPMATE_EMAIL: not a valid email'; end if;
  if p_role not in ('admin', 'user') or p_status not in ('active', 'blocked', 'removed') then raise exception 'bad role or status'; end if;
  if e = a.email and (p_role <> 'admin' or p_status <> 'active') then raise exception 'MAPMATE_SELF: you cannot remove, block or demote yourself'; end if;
  insert into mapmate_users(email, name, role, status, created_by) values (e, nullif(trim(p_name), ''), p_role, p_status, a.email)
  on conflict (email) do update set name = coalesce(nullif(trim(p_name), ''), mapmate_users.name), role = p_role, status = p_status, updated_at = now(), updated_by = a.email;
  if p_status <> 'active' then update mapmate_sessions set ended_at = now(), ended_by = 'admin ' || a.email where email = e and ended_at is null; end if;
end $$;

create or replace function public.mapmate_admin_sessions(p_token uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a mapmate_users;
begin
  a := mapmate__admin(p_token);
  return coalesce((select jsonb_agg(jsonb_build_object('id', md5(s.token::text), 'email', s.email, 'name', u.name, 'created_at', s.created_at,
      'last_seen', s.last_seen, 'expires_at', s.expires_at, 'ended_at', s.ended_at, 'ended_by', s.ended_by, 'user_agent', s.user_agent,
      'active', s.ended_at is null and s.expires_at > now(), 'this', s.token = p_token) order by s.created_at desc)
    from (select * from mapmate_sessions order by created_at desc limit 300) s left join mapmate_users u on u.email = s.email), '[]');
end $$;

create or replace function public.mapmate_admin_end_session(p_token uuid, p_id text) returns void
language plpgsql security definer set search_path = public as $$
declare a mapmate_users;
begin
  a := mapmate__admin(p_token);
  update mapmate_sessions set ended_at = now(), ended_by = 'admin ' || a.email where md5(token::text) = p_id and ended_at is null;
end $$;

create or replace function public.mapmate_admin_setting(p_token uuid, p_key text, p_value numeric) returns void
language plpgsql security definer set search_path = public as $$
declare a mapmate_users;
begin
  a := mapmate__admin(p_token);
  if p_key not in ('daily_limit', 'admin_daily_limit', 'queue_limit', 'per_user_running', 'wait_start_min', 'wait_done_min', 'session_days', 'max_hotels', 'trust_users', 'trust_ratio') then raise exception 'unknown setting'; end if;
  if p_value < 0 or p_value > 1000 or (p_key = 'max_hotels' and (p_value < 2 or p_value > 4)) or (p_key in ('trust_users', 'per_user_running', 'session_days') and p_value < 1) then raise exception 'MAPMATE_RANGE: value out of range'; end if;
  update mapmate_settings set value = to_jsonb(p_value), updated_by = a.email, updated_at = now() where key = p_key;
end $$;

create or replace function public.mapmate_admin_pairs(p_token uuid, p_state text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a mapmate_users;
begin
  a := mapmate__admin(p_token);
  return coalesce((select jsonb_agg(mapmate__pair_state(pair_key) || jsonb_build_object('names', names, 'updated_at', updated_at,
      'last', last_result - 'row' - 'hotels') order by updated_at desc)
    from mapmate_pairs where (coalesce(p_state, '') = '' and state <> 'none') or state = p_state), '[]');
end $$;

-- admin changes (confirms) the verdict of a pair, or deletes its trusted result (votes stay, trust starts again from zero)
create or replace function public.mapmate_admin_pair_set(p_token uuid, p_key text, p_verdict text) returns void
language plpgsql security definer set search_path = public as $$
declare a mapmate_users;
begin
  a := mapmate__admin(p_token);
  if p_verdict is null then
    update mapmate_pairs set state = 'none', trusted_verdict = null, trusted_at = null, trusted_users = null, admin_verdict = null, admin_by = null, admin_at = null,
      trust_reset_at = now(), updated_at = now() where pair_key = p_key;
  else
    if p_verdict not in ('Same', 'Different', 'Need Manual Check') then raise exception 'bad verdict'; end if;
    update mapmate_pairs set state = 'admin', admin_verdict = p_verdict, admin_by = coalesce(a.name, a.email), admin_at = now(), updated_at = now() where pair_key = p_key;
  end if;
end $$;

create or replace function public.mapmate_admin_notifications(p_token uuid, p_mark_seen boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a mapmate_users; out jsonb;
begin
  a := mapmate__admin(p_token);
  select coalesce(jsonb_agg(to_jsonb(n) - 'seen_by' || jsonb_build_object('seen', a.email = any(n.seen_by)) order by n.created_at desc), '[]') into out
    from (select * from mapmate_notifications order by created_at desc limit 200) n;
  if p_mark_seen then update mapmate_notifications set seen_by = seen_by || a.email where not (a.email = any(seen_by)); end if;
  return out;
end $$;

create or replace function public.mapmate_admin_usage(p_token uuid, p_days int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a mapmate_users; since timestamptz := mapmate__today_ist() - make_interval(days => greatest(coalesce(p_days, 1), 1) - 1);
begin
  a := mapmate__admin(p_token);
  return jsonb_build_object('since', since,
    'totals', (select jsonb_build_object('all', count(*), 'audit', count(*) filter (where kind = 'audit'), 'free', count(*) filter (where kind = 'free'),
        'reused', count(*) filter (where kind = 'reused'), 'failed', count(*) filter (where status = 'failed'), 'pairs', coalesce(sum(array_length(pair_keys, 1)), 0))
      from mapmate_compares where created_at >= since and deleted_at is null),
    'by_user', coalesce((select jsonb_agg(x order by x.all_n desc) from (select email, max(name) name, count(*) all_n, count(*) filter (where kind = 'audit') audit,
        count(*) filter (where kind = 'free') free, count(*) filter (where kind = 'reused') reused
      from mapmate_compares where created_at >= since and deleted_at is null group by email) x), '[]'),
    'by_reason', coalesce((select jsonb_object_agg(coalesce(reason, 'none'), n) from (select reason, count(*) n from mapmate_compares where kind = 'free' and created_at >= since group by reason) r), '{}'));
end $$;

create or replace function public.mapmate_admin_feedback(p_token uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a mapmate_users;
begin
  a := mapmate__admin(p_token);
  return coalesce((select jsonb_agg(to_jsonb(f) order by f.created_at desc) from (select * from mapmate_feedback order by created_at desc limit 300) f), '[]');
end $$;

create or replace function public.mapmate_admin_feedback_done(p_token uuid, p_id bigint, p_done boolean) returns void
language plpgsql security definer set search_path = public as $$
declare a mapmate_users;
begin
  a := mapmate__admin(p_token);
  update mapmate_feedback set done_at = case when p_done then now() end, done_by = case when p_done then a.email end where id = p_id;
end $$;

-- internal helpers: never callable from the browser
revoke execute on function public.mapmate__setting(text, numeric), public.mapmate__me(uuid), public.mapmate__admin(uuid), public.mapmate__verdict(text),
  public.mapmate__today_ist(), public.mapmate__trust(text, text), public.mapmate__vote(text, text, text, text, uuid), public.mapmate__pair_state(text),
  public.mapmate__find_pair(jsonb) from public, anon, authenticated;
-- mapmate_login needs a verified sign-in (authenticated); the rest check the MapMate session token themselves
revoke execute on function public.mapmate_login(text, text) from public, anon;
grant execute on function public.mapmate_login(text, text) to authenticated;
