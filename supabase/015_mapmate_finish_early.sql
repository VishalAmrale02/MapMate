-- MapMate 015 (16 Dec 2026): Compare finishes as soon as the audit runner has saved the result rows (the audit portal's Compare tab does
-- the same: it shows the rows when they are saved, about 10 s before the job is closed). Only mapmate_finish changes; audit tables are only read.
create or replace function mapmate_finish(p_token uuid, p_compare uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u mapmate_users; c mapmate_compares; j record; nres int; rows jsonb; verd jsonb; pp jsonb; k int := 0; r jsonb; ln jsonb; v text; owner mapmate_users;
begin
  u := mapmate__me(p_token);
  select * into c from mapmate_compares where id = p_compare and (email = u.email or u.role = 'admin');
  if c.id is null then raise exception 'MAPMATE_NOT_FOUND'; end if;
  if c.job_id is null or c.status = 'done' then return to_jsonb(c); end if;
  select status, notes, started_at, processed_at into j from audit_jobs where id = c.job_id;
  if j.status is null then return to_jsonb(c); end if;
  if j.status = 'processing' and c.status = 'queued' then update mapmate_compares set status = 'running' where id = c.id; end if;
  -- like the audit portal's Compare tab: the result counts as soon as the runner has saved every pair (non-provisional), before the job is closed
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
end $$;

