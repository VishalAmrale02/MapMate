-- MapMate 014 (16 Dec 2026): the answer is always Same or Different, never "Need Manual Check".
-- Only mapmate_* objects are created or changed. No audit table (audit_jobs, audit_pairs, kit_files ...) is read differently, altered or written.
-- Old values are copied to the new table mapmate_nmc_backup before they are rewritten, so the change can be reverted.

create table if not exists mapmate_nmc_backup (id bigserial primary key, tbl text not null, key text not null, data jsonb, at timestamptz not null default now());
alter table mapmate_nmc_backup enable row level security;
revoke all on mapmate_nmc_backup from anon, authenticated;

-- Same order as mmLean() in the page: the audit's suggestion, a double listing on one site, also-known-as proof, one listing for both
-- hotels, the names. A leaned answer gets Low confidence and "manual" = the short reason for "Manual check recommended".
create or replace function mapmate__lean(r jsonb, n1 text default '', n2 text default '')
returns jsonb language plpgsql immutable set search_path = public as $$
declare v text := mapmate__verdict(r ->> 'verdict'); d jsonb := coalesce(r -> 'data', '{}'); conf text := d ->> 'confidence';
  s text; why text; dwc int := coalesce((d #>> '{doubleWeb,count}')::int, 0); a text; b text;
begin
  why := btrim(regexp_replace(coalesce(nullif(d ->> 'reasonShort', ''), nullif(d ->> 'scenario', ''), 'the audit could not confirm it'),
    '[,;.]?\s*(please (check manually|confirm)|check manually)\.?$', '', 'i'));
  if v in ('Same', 'Different') then
    conf := coalesce(conf, case when dwc >= 2 then 'High' when jsonb_array_length(coalesce(d -> 'aka', '[]')) > 0 then 'Medium' else 'High' end);
    return jsonb_build_object('verdict', v, 'confidence', conf, 'manual', case when conf = 'Low' then why end, 'lean', false);
  end if;
  s := mapmate__verdict(coalesce(d ->> 'auditSuggestion', d #>> '{suggestion,decision}'));
  if s is null or s not in ('Same', 'Different') then
    a := lower(regexp_replace(coalesce(n1, ''), '[^a-zA-Z0-9]', '', 'g')); b := lower(regexp_replace(coalesce(n2, ''), '[^a-zA-Z0-9]', '', 'g'));
    if dwc >= 2 then s := case when d #>> '{doubleWeb,kind}' = 'identical' then 'Same' else 'Different' end;
    elsif jsonb_array_length(coalesce(d -> 'aka', '[]')) > 0 then s := 'Same';
    elsif exists (select 1 from jsonb_array_elements(coalesce(d -> 'listings', '[]')) l where lower(l ->> 'forMaster') = 'both') then s := 'Same';
    elsif a <> '' and a = b then s := 'Same';
    else s := 'Different'; end if;
  end if;
  return jsonb_build_object('verdict', s, 'confidence', 'Low', 'manual', why, 'lean', true);
end $$;

-- mapmate_finish: the saved verdicts are Same / Different. A leaned answer (the audit said Needs Manual Check) is not a vote.
create or replace function mapmate_finish(p_token uuid, p_compare uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u mapmate_users; c mapmate_compares; j record; rows jsonb; verd jsonb; pp jsonb; k int := 0; r jsonb; ln jsonb; v text; owner mapmate_users;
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

-- free check rows: Same / Different only; Low confidence carries the "manual check" reason
create or replace function mapmate_free(p_token uuid, p_compare uuid, p_result jsonb, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare u mapmate_users; res jsonb;
begin
  u := mapmate__me(p_token);
  select jsonb_agg(case when x ->> 'verdict' in ('Same', 'Different') then x
    else x || jsonb_build_object('verdict', 'Different', 'confidence', 'Low', 'manual', coalesce(x ->> 'why', 'not enough evidence')) end order by o)
    into res from jsonb_array_elements(coalesce(p_result, '[]')) with ordinality t(x, o);
  update mapmate_compares set free_result = res, reason = coalesce(reason, p_reason),
    status = case when status = 'done' then status when job_id is not null and status in ('queued', 'running') then status else 'free' end,
    kind = case when status = 'done' or (job_id is not null and status in ('queued', 'running')) then kind else 'free' end,
    verdicts = case when status = 'done' then verdicts else (select jsonb_agg(jsonb_build_object('pair', o - 1, 'verdict', x ->> 'verdict', 'confidence', x ->> 'confidence', 'manual', x ->> 'manual', 'source', 'free')) from jsonb_array_elements(res) with ordinality t(x, o)) end,
    finished_at = coalesce(finished_at, now())
  where id = p_compare and email = u.email;
end $$;

-- corrections and admin results: Same or Different only
create or replace function mapmate_correct(p_token uuid, p_compare uuid, p_pair integer, p_verdict text, p_reason text, p_links jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u mapmate_users; c mapmate_compares; pp jsonb; v_id uuid;
begin
  u := mapmate__me(p_token);
  if p_verdict not in ('Same', 'Different') then raise exception 'bad verdict'; end if;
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

create or replace function mapmate_correction_edit(p_token uuid, p_id uuid, p_verdict text, p_reason text, p_links jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare u mapmate_users; f mapmate_corrections;
begin
  u := mapmate__me(p_token);
  select * into f from mapmate_corrections where id = p_id and removed_at is null and (email = u.email or u.role = 'admin');
  if f.id is null then raise exception 'MAPMATE_NOT_FOUND'; end if;
  if p_verdict not in ('Same', 'Different') or coalesce(trim(p_reason), '') = '' then raise exception 'MAPMATE_REASON: please write the reason'; end if;
  update mapmate_corrections set verdict = p_verdict, reason = left(trim(p_reason), 2000), links = coalesce(p_links, links), edited_at = now(), edited_by = coalesce(u.name, u.email) where id = p_id;
  if f.email = u.email then perform mapmate__vote(f.pair_key, u.email, p_verdict, 'correction', f.compare_id); end if;
end $$;

create or replace function mapmate_admin_pair_set(p_token uuid, p_key text, p_verdict text)
returns void language plpgsql security definer set search_path = public as $$
declare a mapmate_users;
begin
  a := mapmate__admin(p_token);
  if p_verdict is null then
    update mapmate_pairs set state = 'none', trusted_verdict = null, trusted_at = null, trusted_users = null, admin_verdict = null, admin_by = null, admin_at = null,
      trust_reset_at = now(), updated_at = now() where pair_key = p_key;
  else
    if p_verdict not in ('Same', 'Different') then raise exception 'bad verdict'; end if;
    update mapmate_pairs set state = 'admin', admin_verdict = p_verdict, admin_by = coalesce(a.name, a.email), admin_at = now(), updated_at = now() where pair_key = p_key;
  end if;
end $$;

-- existing MapMate rows that still say "Need Manual Check": backed up, then rewritten with the same rule
insert into mapmate_nmc_backup(tbl, key, data)
  select 'mapmate_compares', id::text, jsonb_build_object('verdicts', verdicts, 'free_result', free_result) from mapmate_compares
  where verdicts::text like '%Manual Check%' or free_result::text like '%Manual Check%';
insert into mapmate_nmc_backup(tbl, key, data)
  select 'mapmate_pairs', pair_key, jsonb_build_object('last_result_verdict', last_result -> 'verdict', 'admin_verdict', admin_verdict, 'state', state) from mapmate_pairs
  where admin_verdict = 'Need Manual Check' or last_result ->> 'verdict' = 'Need Manual Check';

update mapmate_compares c set free_result = (select jsonb_agg(case when x ->> 'verdict' in ('Same', 'Different') then x
    else x || jsonb_build_object('verdict', 'Different', 'confidence', 'Low', 'manual', coalesce(x ->> 'why', 'not enough evidence')) end order by o) from jsonb_array_elements(c.free_result) with ordinality t(x, o))
  where free_result::text like '%Manual Check%' and jsonb_typeof(free_result) = 'array';
update mapmate_compares c set verdicts = (select jsonb_agg(case when x ->> 'verdict' in ('Same', 'Different') then x
    else x || (select jsonb_build_object('verdict', l ->> 'verdict', 'confidence', l ->> 'confidence', 'manual', l ->> 'manual')
               from (select case when c.result -> (o - 1)::int is not null
                 then mapmate__lean(c.result -> (o - 1)::int, c.pairs #>> array[(o - 1)::text, 'names', '0'], c.pairs #>> array[(o - 1)::text, 'names', '1'])
                 else jsonb_build_object('verdict', 'Different', 'confidence', 'Low', 'manual', 'not enough evidence') end l) z) end order by o)
    from jsonb_array_elements(c.verdicts) with ordinality t(x, o))
  where verdicts::text like '%Manual Check%' and jsonb_typeof(verdicts) = 'array';
update mapmate_pairs p set last_result = last_result || (select jsonb_build_object('verdict', l ->> 'verdict', 'confidence', l ->> 'confidence', 'manual', l ->> 'manual')
    from (select mapmate__lean(coalesce(p.last_result -> 'row', '{}'), p.names[1], p.names[2]) l) z)
  where last_result ->> 'verdict' = 'Need Manual Check';
update mapmate_pairs set state = 'none', admin_verdict = null, admin_by = null, admin_at = null, updated_at = now() where admin_verdict = 'Need Manual Check';
