-- Restore file for 019: the three MapMate functions exactly as they were before 019 (16 Dec 2026).
-- Run this to undo 019's function changes. The added columns, table and settings are harmless and can stay.
-- Settings before 019: per_user_running = 1 (compare_parallel, search_daily_limit, search_per_compare did not exist).

CREATE OR REPLACE FUNCTION public.mapmate_start(p_token uuid, p_mode text, p_hotels jsonb, p_raw jsonb, p_pairs jsonb, p_force boolean, p_previous_of uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare u mapmate_users; keys text[]; prev jsonb := '[]'; pp jsonb; fk text; pr mapmate_pairs; v_id uuid := gen_random_uuid();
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
  if all_found and not coalesce(p_force, false) then
    insert into mapmate_compares(id, email, name, mode, hotels, raw, pair_keys, pairs, kind, status, reason, verdicts, result, previous, finished_at, search)
    values (v_id, u.email, u.name, p_mode, p_hotels, p_raw, keys, p_pairs, 'reused', 'reused', 'Compared before: saved result shown, no new research',
      (select jsonb_agg(jsonb_build_object('pair', o - 1, 'verdict', x ->> 'verdict', 'confidence', x ->> 'confidence', 'source', 'saved')) from jsonb_array_elements(prev) with ordinality t(x, o)),
      null, prev, now(), srch);
    return jsonb_build_object('ok', true, 'reused', true, 'compare', (select to_jsonb(c) from mapmate_compares c where c.id = v_id));
  end if;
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
end $function$
;

CREATE OR REPLACE FUNCTION public.mapmate_queue(p_token uuid, p_compare uuid, p_path text, p_names text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.mapmate_finish(p_token uuid, p_compare uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u mapmate_users; c mapmate_compares; j record; nres int; rows jsonb; verd jsonb; pp jsonb; k int := 0; r jsonb; ln jsonb; v text; owner mapmate_users;
begin
  u := mapmate__me(p_token);
  select * into c from mapmate_compares where id = p_compare and (email = u.email or u.role = 'admin');
  if c.id is null then raise exception 'MAPMATE_NOT_FOUND'; end if;
  if c.job_id is null or c.status = 'done' then return to_jsonb(c); end if;
  select status, notes, started_at, processed_at into j from audit_jobs where id = c.job_id;
  if j.status is null then return to_jsonb(c); end if;
  if j.status = 'processing' and c.status = 'queued' then update mapmate_compares set status = 'running' where id = c.id; end if;
  select count(*) into nres from audit_pairs p where p.job_id = c.job_id and not p.provisional;
  if j.status in ('failed', 'cancelled') and nres < jsonb_array_length(c.pairs) then
    update mapmate_compares set status = case when free_result is not null then 'free' else 'failed' end, kind = 'free',
      reason = coalesce(reason, 'failed'), finished_at = now() where id = c.id;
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
  end if;
  select * into c from mapmate_compares where id = p_compare;
  return to_jsonb(c) || jsonb_build_object('job', jsonb_build_object('status', j.status, 'notes', j.notes, 'started_at', j.started_at));
end $function$
;

CREATE OR REPLACE FUNCTION public.mapmate_admin_setting(p_token uuid, p_key text, p_value numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a mapmate_users;
begin
  a := mapmate__admin(p_token);
  if p_key not in ('daily_limit', 'admin_daily_limit', 'fast_daily_limit', 'queue_limit', 'per_user_running', 'wait_start_min', 'wait_done_min', 'session_days', 'max_hotels', 'trust_users', 'trust_ratio', 'self_join_per_hour') then raise exception 'unknown setting'; end if;
  if p_value < 0 or p_value > 1000 or (p_key = 'max_hotels' and (p_value < 2 or p_value > 4)) or (p_key in ('trust_users', 'per_user_running', 'session_days') and p_value < 1) then raise exception 'MAPMATE_RANGE: value out of range'; end if;
  update mapmate_settings set value = to_jsonb(p_value), updated_by = a.email, updated_at = now() where key = p_key;
end $function$
;
