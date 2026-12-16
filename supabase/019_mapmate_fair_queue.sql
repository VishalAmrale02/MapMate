-- 019: fair queue for 25 people (MapMate objects only; no DROP, no DELETE, no TRUNCATE)
-- New columns on MapMate's own table
alter table mapmate_compares add column if not exists q_path text;
alter table mapmate_compares add column if not exists q_names text;
alter table mapmate_compares add column if not exists released_at timestamptz;
alter table mapmate_compares add column if not exists extra jsonb;

-- Free web search helper: MapMate's own daily counter
create table if not exists mapmate_search_usage (day date not null, source text not null, used int not null default 0, failed int not null default 0, primary key (day, source));
alter table mapmate_search_usage enable row level security;
revoke all on mapmate_search_usage from anon, authenticated;

-- Settings (MapMate's own table): 2 running per person, 25 Compare jobs at the audit runner at once, web-search budget
-- daily budgets = each source's free monthly quota / 30 (google: 100 a day, only if a key exists)
insert into mapmate_settings(key, value) values ('per_user_running', '2'), ('compare_parallel', '25'), ('search_per_compare', '3'),
  ('search_daily_google', '100'), ('search_daily_tavily', '33'), ('search_daily_exa', '33'), ('search_daily_brave', '33')
on conflict (key) do update set value = excluded.value, updated_at = now();

-- Release waiting Compares to the audit runner: round-robin between people, at most per_user_running each, at most compare_parallel in total.
create or replace function mapmate__release() returns int
language plpgsql security definer set search_path to 'public' as $$
declare cap int; per int; inflight int; c mapmate_compares; n int := 0; u mapmate_users;
begin
  perform pg_advisory_xact_lock(hashtext('mapmate_release'));
  cap := mapmate__setting('compare_parallel', 25); per := mapmate__setting('per_user_running', 2);
  loop
    select count(distinct m.job_id) into inflight from mapmate_compares m join audit_jobs j on j.id = m.job_id
      where m.created_at > now() - interval '3 hours' and j.status in ('queued', 'processing');
    exit when inflight >= cap;
    select w.* into c from mapmate_compares w
      where w.status = 'waiting' and w.q_path is not null and coalesce(w.reason, '') <> 'shared' and w.created_at > now() - interval '1 day'
        and (select count(*) from mapmate_compares m join audit_jobs j on j.id = m.job_id
             where m.email = w.email and coalesce(m.reason, '') <> 'shared' and m.created_at > now() - interval '3 hours' and j.status in ('queued', 'processing')) < per
      order by (select max(m.released_at) from mapmate_compares m where m.email = w.email) asc nulls first, w.created_at asc
      limit 1;
    exit when c.id is null;
    select * into u from mapmate_users where email = c.email;
    insert into audit_jobs(id, file_name, file_type, storage_path, status, env, pairs_total, rows_total, dup_rows, est_minutes, uploaded_by)
    values (c.job_id, 'Compare - ' || left(regexp_replace(coalesce(c.q_names, ''), '[\\/:*?"<>|]+', ' ', 'g'), 140) || '.xlsx',
      case when c.mode = 'rej' then 'rejected_duplicate' else 'duplicate_review' end, c.q_path, 'queued', 'compare',
      array_length(c.pair_keys, 1), array_length(c.pair_keys, 1) * 2, 'all', 5, 'MapMate (' || coalesce(u.name, u.email) || ')')
    on conflict (id) do nothing;
    update mapmate_compares set status = 'queued', released_at = now() where job_id = c.job_id and status = 'waiting';
    n := n + 1; c := null;
  end loop;
  return n;
end $$;
revoke all on function mapmate__release() from public, anon, authenticated;

-- Place in the queue and an estimate, for the person waiting
create or replace function mapmate__wait_info(p_compare uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare c mapmate_compares; place int := 0; ahead_q int := 0; cap int; oldest int;
begin
  select * into c from mapmate_compares where id = p_compare;
  cap := mapmate__setting('compare_parallel', 25);
  if c.status = 'waiting' then
    select count(*) + 1 into place from mapmate_compares w where w.status = 'waiting' and coalesce(w.reason, '') <> 'shared' and w.created_at > now() - interval '1 day' and w.created_at < c.created_at;
  end if;
  select count(*) into ahead_q from audit_jobs j where j.env = 'compare' and j.status = 'queued' and j.removed_at is null
    and j.created_at < coalesce((select created_at from audit_jobs where id = c.job_id), now());
  select extract(epoch from now() - min(j.created_at))::int into oldest from audit_jobs j where j.env = 'compare' and j.status = 'queued' and j.removed_at is null;
  return jsonb_build_object('place', place, 'ahead_in_runner', ahead_q, 'capacity', cap, 'oldest_queued_s', coalesce(oldest, 0),
    'est_s', (ceil((place + ahead_q)::numeric / greatest(cap, 1)) * 80 + 80)::int);
end $$;
revoke all on function mapmate__wait_info(uuid) from public, anon, authenticated;

-- Start: same pair already running -> share that job; daily limit -> no free check, a clear message instead
create or replace function mapmate_start(p_token uuid, p_mode text, p_hotels jsonb, p_raw jsonb, p_pairs jsonb, p_force boolean, p_previous_of uuid)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare u mapmate_users; keys text[]; prev jsonb := '[]'; pp jsonb; fk text; pr mapmate_pairs; v_id uuid := gen_random_uuid();
  used int; lim int; all_found boolean := true; srch text; maxh int; job uuid := gen_random_uuid(); sh mapmate_compares;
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
  if all_found and not coalesce(p_force, false) then
    insert into mapmate_compares(id, email, name, mode, hotels, raw, pair_keys, pairs, kind, status, reason, verdicts, result, previous, finished_at, search)
    values (v_id, u.email, u.name, p_mode, p_hotels, p_raw, keys, p_pairs, 'reused', 'reused', 'Compared before: saved result shown, no new research',
      (select jsonb_agg(jsonb_build_object('pair', o - 1, 'verdict', x ->> 'verdict', 'confidence', x ->> 'confidence', 'source', 'saved')) from jsonb_array_elements(prev) with ordinality t(x, o)),
      null, prev, now(), srch);
    return jsonb_build_object('ok', true, 'reused', true, 'compare', (select to_jsonb(c) from mapmate_compares c where c.id = v_id));
  end if;
  -- the same pair(s) are being compared right now by someone: follow that job, no second research
  select m.* into sh from mapmate_compares m where m.pair_keys = keys and m.mode = p_mode and m.kind = 'audit' and m.job_id is not null
    and m.status in ('waiting', 'queued', 'running') and m.created_at > now() - interval '1 hour' and coalesce(m.reason, '') <> 'shared'
    order by m.created_at desc limit 1;
  if sh.id is not null then
    insert into mapmate_compares(id, email, name, mode, hotels, raw, pair_keys, pairs, kind, status, reason, job_id, previous, previous_of, search, started_at, q_path, q_names)
    values (v_id, u.email, u.name, p_mode, p_hotels, p_raw, keys, p_pairs, 'audit', sh.status, 'shared', sh.job_id,
      case when exists (select 1 from jsonb_array_elements(prev) x where x <> 'null'::jsonb) then prev end, p_previous_of, srch, now(), sh.q_path, sh.q_names);
    return jsonb_build_object('ok', true, 'shared', true, 'compare_id', v_id, 'job_id', sh.job_id, 'status', sh.status, 'previous', prev);
  end if;
  select count(*) into used from mapmate_compares where email = u.email and kind = 'audit' and coalesce(reason, '') <> 'shared' and created_at >= mapmate__today_ist();
  lim := case when u.role = 'admin' then mapmate__setting('admin_daily_limit', 30) else mapmate__setting('daily_limit', 10) end;
  if used >= lim then
    return jsonb_build_object('ok', false, 'reason', 'limit', 'used_today', used, 'daily_limit', lim, 'previous', prev);
  end if;
  insert into mapmate_compares(id, email, name, mode, hotels, raw, pair_keys, pairs, kind, status, job_id, previous, previous_of, search, started_at)
  values (v_id, u.email, u.name, p_mode, p_hotels, p_raw, keys, p_pairs, 'audit', 'queued', job,
    case when exists (select 1 from jsonb_array_elements(prev) x where x <> 'null'::jsonb) then prev end, p_previous_of, srch, now());
  return jsonb_build_object('ok', true, 'used_today', used, 'daily_limit', lim, 'compare_id', v_id, 'job_id', job, 'previous', prev);
end $$;

-- Queue: the file is uploaded; the job waits its turn and is released fairly
create or replace function mapmate_queue(p_token uuid, p_compare uuid, p_path text, p_names text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users; c mapmate_compares;
begin
  u := mapmate__me(p_token);
  select * into c from mapmate_compares where id = p_compare and email = u.email;
  if c.id is null or c.kind <> 'audit' or c.job_id is null then raise exception 'MAPMATE_NOT_FOUND'; end if;
  if coalesce(c.reason, '') = 'shared' then return jsonb_build_object('ok', true, 'status', c.status) || mapmate__wait_info(c.id); end if;
  if p_path <> 'mapmate/' || c.job_id || '/compare.xlsx' then raise exception 'bad path'; end if;
  if not exists (select 1 from audit_jobs where id = c.job_id) then
    update mapmate_compares set q_path = p_path, q_names = p_names, status = 'waiting' where id = c.id and status in ('queued', 'waiting');
    perform mapmate__release();
  end if;
  select * into c from mapmate_compares where id = p_compare;
  return jsonb_build_object('ok', true, 'status', c.status) || mapmate__wait_info(c.id);
end $$;

-- Finish (polled every second): releases waiting jobs fairly, follows shared jobs, returns place and estimate while waiting
create or replace function mapmate_finish(p_token uuid, p_compare uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users; c mapmate_compares; j record; nres int; rows jsonb; verd jsonb; pp jsonb; k int := 0; r jsonb; ln jsonb; v text; owner mapmate_users;
begin
  u := mapmate__me(p_token);
  select * into c from mapmate_compares where id = p_compare and (email = u.email or u.role = 'admin');
  if c.id is null then raise exception 'MAPMATE_NOT_FOUND'; end if;
  if c.job_id is null or c.status = 'done' then return to_jsonb(c); end if;
  if c.status = 'waiting' then perform mapmate__release(); select * into c from mapmate_compares where id = p_compare; end if;
  select status, notes, started_at, processed_at into j from audit_jobs where id = c.job_id;
  if j.status is null then return to_jsonb(c) || jsonb_build_object('wait', mapmate__wait_info(c.id)); end if;
  if c.status = 'waiting' then update mapmate_compares set status = 'queued' where id = c.id; c.status := 'queued'; end if;
  if j.status = 'processing' and c.status = 'queued' then update mapmate_compares set status = 'running' where id = c.id; end if;
  select count(*) into nres from audit_pairs p where p.job_id = c.job_id and not p.provisional;
  if j.status in ('failed', 'cancelled') and nres < jsonb_array_length(c.pairs) then
    update mapmate_compares set status = 'failed', reason = coalesce(reason, 'failed'), finished_at = now() where id = c.id;
  elsif j.status = 'done' or nres >= jsonb_array_length(c.pairs) then
    select jsonb_agg(jsonb_build_object('verdict', p.verdict, 'data', p.data) order by p.pair_no) into rows
      from audit_pairs p where p.job_id = c.job_id and not p.provisional;
    select * into owner from mapmate_users where email = c.email;
    verd := '[]';
    for pp in select x from jsonb_array_elements(c.pairs) x loop
      r := rows -> k; ln := mapmate__lean(coalesce(r, '{}'), pp #>> '{names,0}', pp #>> '{names,1}'); v := ln ->> 'verdict';
      verd := verd || jsonb_build_array(jsonb_build_object('pair', k, 'verdict', v, 'confidence', ln ->> 'confidence', 'manual', ln ->> 'manual', 'source', 'audit'));
      if r is not null then
        insert into mapmate_pairs(pair_key, n1, n2, c1, c2, a1, a2, names, last_result)
        values (pp ->> 'key', pp #>> '{n,0}', pp #>> '{n,1}', pp #>> '{c,0}', pp #>> '{c,1}', coalesce(pp #>> '{a,0}', ''), coalesce(pp #>> '{a,1}', ''),
          array[pp #>> '{names,0}', pp #>> '{names,1}'],
          jsonb_build_object('verdict', v, 'confidence', ln ->> 'confidence', 'manual', ln ->> 'manual', 'row', r, 'compare_id', c.id, 'email', c.email, 'name', coalesce(owner.name, c.email), 'at', now(), 'kind', 'audit', 'mode', c.mode,
            'hotels', jsonb_build_array(c.hotels -> ((pp ->> 'i')::int), c.hotels -> ((pp ->> 'j')::int))))
        on conflict (pair_key) do update set last_result = excluded.last_result, names = excluded.names, updated_at = now();
        if not (ln ->> 'lean')::boolean then perform mapmate__vote(pp ->> 'key', c.email, v, 'audit', c.id); end if;
      end if;
      k := k + 1;
    end loop;
    update mapmate_compares set status = 'done', kind = 'audit', result = rows, verdicts = verd, finished_at = coalesce(j.processed_at, now()) where id = c.id;
    perform mapmate__release();
  end if;
  select * into c from mapmate_compares where id = p_compare;
  return to_jsonb(c) || jsonb_build_object('job', jsonb_build_object('status', j.status, 'notes', j.notes, 'started_at', j.started_at), 'wait', mapmate__wait_info(c.id));
end $$;

-- Web search helper: take up to p_n searches from one source's free budget for today (called by the mapmate-search edge function with the person's token)
create or replace function mapmate_search_take(p_token uuid, p_source text, p_n int)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users; lim int; per int; cur int; got int; d date := (now() at time zone 'Asia/Kolkata')::date;
begin
  u := mapmate__me(p_token);
  if p_source not in ('google', 'tavily', 'exa', 'brave') then raise exception 'bad source'; end if;
  lim := mapmate__setting('search_daily_' || p_source, 0); per := mapmate__setting('search_per_compare', 3);
  insert into mapmate_search_usage(day, source) values (d, p_source) on conflict (day, source) do nothing;
  select used into cur from mapmate_search_usage where day = d and source = p_source for update;
  got := greatest(0, least(greatest(coalesce(p_n, 0), 0), per, lim - cur));
  update mapmate_search_usage set used = cur + got where day = d and source = p_source;
  return jsonb_build_object('allowed', got, 'used', cur + got, 'daily_limit', lim);
end $$;

-- A source failed (key missing, quota ended early, error): counted so the Usage page shows it
create or replace function mapmate_search_failed(p_token uuid, p_source text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users; d date := (now() at time zone 'Asia/Kolkata')::date;
begin
  u := mapmate__me(p_token);
  if p_source not in ('google', 'tavily', 'exa', 'brave') then raise exception 'bad source'; end if;
  insert into mapmate_search_usage(day, source, failed) values (d, p_source, 1) on conflict (day, source) do update set failed = mapmate_search_usage.failed + 1;
  return jsonb_build_object('ok', true);
end $$;

-- Save the web-search extras on the person's own Compare
create or replace function mapmate_extra_save(p_token uuid, p_compare uuid, p_extra jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users;
begin
  u := mapmate__me(p_token);
  update mapmate_compares set extra = p_extra where id = p_compare and email = u.email;
  return jsonb_build_object('ok', found);
end $$;

-- Admin Usage page: web-search quota of each source, today and this month
create or replace function mapmate_search_quota(p_token uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare a mapmate_users; d date := (now() at time zone 'Asia/Kolkata')::date;
begin
  a := mapmate__admin(p_token);
  return jsonb_build_object('day', d, 'per_compare', mapmate__setting('search_per_compare', 3), 'sources',
    (select jsonb_agg(jsonb_build_object('source', s, 'daily_limit', mapmate__setting('search_daily_' || s, 0),
       'used', coalesce((select used from mapmate_search_usage where day = d and source = s), 0),
       'failed', coalesce((select failed from mapmate_search_usage where day = d and source = s), 0),
       'month_used', coalesce((select sum(used) from mapmate_search_usage where source = s and day >= date_trunc('month', d)), 0)) order by o)
     from unnest(array['google', 'tavily', 'exa', 'brave']) with ordinality t(s, o)));
end $$;

-- Admin Settings page: allow the new settings (same function as before, 6 keys added to the allowed list)
create or replace function mapmate_admin_setting(p_token uuid, p_key text, p_value numeric)
returns void language plpgsql security definer set search_path to 'public' as $$
declare a mapmate_users;
begin
  a := mapmate__admin(p_token);
  if p_key not in ('daily_limit', 'admin_daily_limit', 'fast_daily_limit', 'queue_limit', 'per_user_running', 'wait_start_min', 'wait_done_min', 'session_days', 'max_hotels', 'trust_users', 'trust_ratio', 'self_join_per_hour',
                   'compare_parallel', 'search_per_compare', 'search_daily_google', 'search_daily_tavily', 'search_daily_exa', 'search_daily_brave') then raise exception 'unknown setting'; end if;
  if p_value < 0 or p_value > 1000 or (p_key = 'max_hotels' and (p_value < 2 or p_value > 4)) or (p_key in ('trust_users', 'per_user_running', 'session_days', 'compare_parallel') and p_value < 1) then raise exception 'MAPMATE_RANGE: value out of range'; end if;
  update mapmate_settings set value = to_jsonb(p_value), updated_by = a.email, updated_at = now() where key = p_key;
end $$;
