-- MapMate 018 (16 Dec 2026): save "Check with AI" answers that a person pastes back into MapMate.
-- New mapmate_ objects only. No DROP, DELETE or TRUNCATE; the one UPDATE (hide / show your own entry) has a WHERE on one id and your email. Nothing of the audit portal or the runner is touched.
-- AI answers never count against the daily full-audit limit (they are not mapmate_compares rows).

create table if not exists mapmate_ai_answers (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  email text not null references mapmate_users(email),
  name text,
  pair_key text not null,
  names jsonb not null default '[]',
  ai text,
  verdict text check (verdict in ('Same', 'Different')),
  confidence text,
  manual text,
  answer text not null,
  parsed jsonb not null default '{}',
  audit_verdict text,
  hidden boolean not null default false
);
create index if not exists mapmate_ai_answers_pair on mapmate_ai_answers(pair_key, created_at desc);
create index if not exists mapmate_ai_answers_email on mapmate_ai_answers(email, created_at desc);
alter table mapmate_ai_answers enable row level security;
revoke all on mapmate_ai_answers from anon, authenticated;

-- latest full-audit verdict MapMate has for one pair (exact pair key), or null
create or replace function mapmate__audit_verdict(p_key text) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('verdict', c.verdicts -> (k.n::int - 1) ->> 'verdict', 'confidence', c.verdicts -> (k.n::int - 1) ->> 'confidence',
                            'manual', c.verdicts -> (k.n::int - 1) ->> 'manual', 'at', c.created_at, 'compare_id', c.id)
  from mapmate_compares c, unnest(c.pair_keys) with ordinality k(key, n)
  where k.key = p_key and c.kind = 'audit' and c.deleted_at is null and c.verdicts is not null and jsonb_typeof(c.verdicts) = 'array'
    and c.verdicts -> (k.n::int - 1) ->> 'verdict' is not null
  order by c.created_at desc limit 1
$$;
revoke execute on function mapmate__audit_verdict(text) from public, anon, authenticated;

create or replace function mapmate_ai_audit_for(p_token uuid, p_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u mapmate_users;
begin
  u := mapmate__me(p_token);
  return mapmate__audit_verdict(lower(trim(coalesce(p_key, ''))));
end $$;

-- save one pasted AI answer (at most 100 a day per person, 20 000 characters each)
create or replace function mapmate_ai_save(p_token uuid, p_pair_key text, p_names jsonb, p_ai text, p_verdict text, p_confidence text,
  p_manual text, p_answer text, p_parsed jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u mapmate_users; k text := lower(trim(coalesce(p_pair_key, ''))); a jsonb; rid uuid;
begin
  u := mapmate__me(p_token);
  if k = '' or coalesce(btrim(p_answer), '') = '' then raise exception 'MAPMATE_RANGE: nothing to save'; end if;
  if (select count(*) from mapmate_ai_answers where email = u.email and created_at >= mapmate__today_ist()) >= 100 then
    raise exception 'MAPMATE_RANGE: at most 100 AI answers a day';
  end if;
  a := mapmate__audit_verdict(k);
  insert into mapmate_ai_answers(email, name, pair_key, names, ai, verdict, confidence, manual, answer, parsed, audit_verdict)
  values (u.email, u.name, k, coalesce(p_names, '[]'), left(p_ai, 40), case when p_verdict in ('Same', 'Different') then p_verdict end,
          left(p_confidence, 20), left(p_manual, 300), left(p_answer, 20000), coalesce(p_parsed, '{}'), a ->> 'verdict')
  returning id into rid;
  return jsonb_build_object('status', 'ok', 'id', rid, 'audit', a);
end $$;

-- saved AI answers: for some pairs (Compare page, everyone's), or my own / everyone's (History; everyone's only for admins).
-- An entry you hid is left out of your own views unless p_hidden; admins' All history always shows everything.
create or replace function mapmate_ai_list(p_token uuid, p_keys text[] default null, p_all boolean default false, p_hidden boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u mapmate_users; adm boolean;
begin
  u := mapmate__me(p_token); adm := p_all and u.role = 'admin';
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
    select id, created_at, email, name, pair_key, names, ai, verdict, confidence, manual, answer, parsed, audit_verdict, hidden
    from mapmate_ai_answers
    where (case when p_keys is not null then pair_key = any(p_keys) when adm then true else email = u.email end)
      and (adm or p_hidden or not (hidden and email = u.email))
    order by created_at desc limit 300) x), '[]');
end $$;

-- hide / show one of your own saved AI answers (only your view; nothing is deleted)
create or replace function mapmate_ai_hide(p_token uuid, p_id uuid, p_hidden boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u mapmate_users;
begin
  u := mapmate__me(p_token);
  update mapmate_ai_answers set hidden = coalesce(p_hidden, false) where id = p_id and email = u.email;
  if not found then raise exception 'MAPMATE_NOT_FOUND: you can hide only your own AI answers'; end if;
  return jsonb_build_object('status', 'ok');
end $$;
