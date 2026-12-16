-- 020: admin-only Claude connector + "Needs Claude" queue (MapMate objects only; no DROP, no DELETE, no TRUNCATE; every UPDATE has a WHERE)
-- Nothing here reads or writes audit_jobs, audit_pairs, kit_files or any audit portal / runner object.

-- The "Needs Claude" queue: one row per pair a user asks Claude about
create table if not exists mapmate_claude_queue (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  email text not null references mapmate_users(email),
  name text,
  compare_id uuid,
  pair_key text not null,
  mode text not null default 'dup',
  hotels jsonb not null,           -- the 2 hotels exactly as typed / pasted (name, address, city, country, ids, links)
  free_result jsonb,               -- MapMate's free result shown to the user, for Claude to start from
  status text not null default 'waiting' check (status in ('waiting', 'working', 'done', 'failed')),
  taken_at timestamptz,
  done_at timestamptz,
  answer_id uuid,                  -- the saved result in mapmate_ai_answers
  note text
);
alter table mapmate_claude_queue enable row level security;
revoke all on mapmate_claude_queue from anon, authenticated;

-- The one connector token (only its hash is stored; the token is shown once when an admin creates it)
create table if not exists mapmate_connector (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by text not null,
  token_hash text not null,
  last_used timestamptz,
  revoked_at timestamptz,
  revoked_by text
);
alter table mapmate_connector enable row level security;
revoke all on mapmate_connector from anon, authenticated;

-- The switch "Claude connector", default OFF
insert into mapmate_settings(key, value) values ('claude_connector', '0') on conflict (key) do nothing;

-- Admin Settings page: allow the switch (the 019 list plus 'claude_connector', which must be 0 or 1)
create or replace function mapmate_admin_setting(p_token uuid, p_key text, p_value numeric)
returns void language plpgsql security definer set search_path to 'public' as $$
declare a mapmate_users;
begin
  a := mapmate__admin(p_token);
  if p_key not in ('daily_limit', 'admin_daily_limit', 'fast_daily_limit', 'queue_limit', 'per_user_running', 'wait_start_min', 'wait_done_min', 'session_days', 'max_hotels', 'trust_users', 'trust_ratio', 'self_join_per_hour',
                   'compare_parallel', 'search_per_compare', 'search_daily_google', 'search_daily_tavily', 'search_daily_exa', 'claude_connector') then raise exception 'unknown setting'; end if;
  if p_value < 0 or p_value > 1000 or (p_key = 'max_hotels' and (p_value < 2 or p_value > 4)) or (p_key in ('trust_users', 'per_user_running', 'session_days', 'compare_parallel') and p_value < 1)
     or (p_key = 'claude_connector' and p_value not in (0, 1)) then raise exception 'MAPMATE_RANGE: value out of range'; end if;
  update mapmate_settings set value = to_jsonb(p_value), updated_by = a.email, updated_at = now() where key = p_key;
end $$;

-- Admin: create a new connector token (the previous one stops working at once); returned once, never stored in clear
create or replace function mapmate_admin_connector_new(p_token uuid)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare a mapmate_users; t text := encode(gen_random_bytes(24), 'hex');
begin
  a := mapmate__admin(p_token);
  update mapmate_connector set revoked_at = now(), revoked_by = a.email where revoked_at is null;
  insert into mapmate_connector(created_by, token_hash) values (a.email, mapmate__sha(t));
  return jsonb_build_object('token', t, 'created_at', now());
end $$;

-- Admin: revoke the connector token
create or replace function mapmate_admin_connector_revoke(p_token uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare a mapmate_users; n int;
begin
  a := mapmate__admin(p_token);
  update mapmate_connector set revoked_at = now(), revoked_by = a.email where revoked_at is null;
  get diagnostics n = row_count;
  return jsonb_build_object('revoked', n);
end $$;

-- Admin: is a token active, when was it made and last used, how many requests wait
create or replace function mapmate_admin_connector_info(p_token uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare a mapmate_users;
begin
  a := mapmate__admin(p_token);
  return jsonb_build_object('active', (select to_jsonb(x) - 'token_hash' from mapmate_connector x where revoked_at is null order by created_at desc limit 1),
    'on', mapmate__setting('claude_connector', 0) = 1,
    'waiting', (select count(*) from mapmate_claude_queue where status = 'waiting'),
    'working', (select count(*) from mapmate_claude_queue where status = 'working'));
end $$;

-- The connector's own check: the token must match the active hash and the switch must be ON
create or replace function mapmate__connector(p_ctoken text) returns boolean
language plpgsql security definer set search_path to 'public' as $$
begin
  if mapmate__setting('claude_connector', 0) <> 1 then raise exception 'MAPMATE_CONNECTOR_OFF: the Claude connector is switched off in MapMate Settings'; end if;
  update mapmate_connector set last_used = now() where revoked_at is null and token_hash = mapmate__sha(coalesce(p_ctoken, ''));
  if not found then raise exception 'MAPMATE_CONNECTOR_TOKEN: unknown or revoked connector token'; end if;
  return true;
end $$;
revoke all on function mapmate__connector(text) from public, anon, authenticated;

-- User: "Ask Claude (admin)" puts one pair in the queue (only when the switch is ON; the same pair is not queued twice while it waits)
create or replace function mapmate_claude_ask(p_token uuid, p_compare uuid, p_pair_key text, p_mode text, p_hotels jsonb, p_free jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users; k text := lower(trim(coalesce(p_pair_key, ''))); q mapmate_claude_queue;
begin
  u := mapmate__me(p_token);
  if mapmate__setting('claude_connector', 0) <> 1 then raise exception 'MAPMATE_RANGE: Ask Claude is switched off'; end if;
  if k = '' or jsonb_array_length(coalesce(p_hotels, '[]')) <> 2 then raise exception 'MAPMATE_RANGE: one pair of 2 hotels'; end if;
  select * into q from mapmate_claude_queue where pair_key = k and status in ('waiting', 'working') order by created_at limit 1;
  if q.id is not null then return jsonb_build_object('id', q.id, 'status', q.status, 'already', true); end if;
  if (select count(*) from mapmate_claude_queue where email = u.email and created_at >= mapmate__today_ist()) >= 30 then raise exception 'MAPMATE_RANGE: at most 30 Ask Claude requests a day'; end if;
  insert into mapmate_claude_queue(email, name, compare_id, pair_key, mode, hotels, free_result)
  values (u.email, u.name, p_compare, k, case when p_mode = 'rej' then 'rej' else 'dup' end, p_hotels, p_free) returning * into q;
  return jsonb_build_object('id', q.id, 'status', q.status);
end $$;

-- User: status of the requests for these pairs (anyone's request for the same pair counts: the answer is shared)
create or replace function mapmate_claude_status(p_token uuid, p_keys text[])
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare u mapmate_users;
begin
  u := mapmate__me(p_token);
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'pair_key', pair_key, 'status', status, 'created_at', created_at, 'done_at', done_at, 'answer_id', answer_id, 'note', note, 'mine', email = u.email) order by created_at desc)
    from mapmate_claude_queue where pair_key = any(p_keys) and (email = u.email or u.role = 'admin' or status <> 'failed')), '[]');
end $$;

-- Connector tool get_pending_requests
create or replace function mapmate_mcp_pending(p_ctoken text, p_limit int)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  perform mapmate__connector(p_ctoken);
  return coalesce((select jsonb_agg(jsonb_build_object('request_id', id, 'asked_at', created_at, 'asked_by', coalesce(name, email), 'mode', mode, 'status', status, 'hotels', hotels, 'mapmate_free_result', free_result) order by created_at)
    from (select * from mapmate_claude_queue where status in ('waiting', 'working') order by created_at limit greatest(1, least(coalesce(p_limit, 10), 25))) q), '[]');
end $$;

-- Connector: mark a request as being worked on
create or replace function mapmate_mcp_take(p_ctoken text, p_id uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare q mapmate_claude_queue;
begin
  perform mapmate__connector(p_ctoken);
  update mapmate_claude_queue set status = 'working', taken_at = now() where id = p_id and status in ('waiting', 'working') returning * into q;
  if q.id is null then raise exception 'MAPMATE_NOT_FOUND: no waiting request with this id'; end if;
  return to_jsonb(q);
end $$;

-- Connector tool save_result: stores the checked result as "From Claude (checked by MapMate)" and closes the request
create or replace function mapmate_mcp_save(p_ctoken text, p_id uuid, p_verdict text, p_confidence text, p_manual text, p_answer text, p_parsed jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare q mapmate_claude_queue; rid uuid; a jsonb;
begin
  perform mapmate__connector(p_ctoken);
  if p_verdict not in ('Same', 'Different') then raise exception 'MAPMATE_RANGE: verdict must be Same or Different'; end if;
  select * into q from mapmate_claude_queue where id = p_id and status in ('waiting', 'working');
  if q.id is null then raise exception 'MAPMATE_NOT_FOUND: no open request with this id'; end if;
  a := mapmate__audit_verdict(q.pair_key);
  insert into mapmate_ai_answers(email, name, pair_key, names, ai, verdict, confidence, manual, answer, parsed, audit_verdict)
  values (q.email, q.name, q.pair_key, (select jsonb_agg(h ->> 'HotelName') from jsonb_array_elements(q.hotels) h), 'Claude (connector)', p_verdict,
          left(p_confidence, 20), left(p_manual, 300), left(coalesce(p_answer, ''), 20000), coalesce(p_parsed, '{}'), a ->> 'verdict')
  returning id into rid;
  update mapmate_claude_queue set status = 'done', done_at = now(), answer_id = rid where id = q.id;
  return jsonb_build_object('status', 'saved', 'answer_id', rid, 'request_id', q.id);
end $$;

-- Connector: the free web-search budget (Tavily / Exa) for find_listing_links, shared with the 019 counters
create or replace function mapmate_mcp_search_take(p_ctoken text, p_source text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare lim int; cur int; got int; d date := (now() at time zone 'Asia/Kolkata')::date;
begin
  perform mapmate__connector(p_ctoken);
  if p_source not in ('google', 'tavily', 'exa') then raise exception 'bad source'; end if;
  lim := mapmate__setting('search_daily_' || p_source, 0);
  insert into mapmate_search_usage(day, source) values (d, p_source) on conflict (day, source) do nothing;
  select used into cur from mapmate_search_usage where day = d and source = p_source for update;
  got := case when cur < lim then 1 else 0 end;
  update mapmate_search_usage set used = cur + got where day = d and source = p_source;
  return jsonb_build_object('allowed', got, 'used', cur + got, 'daily_limit', lim);
end $$;
