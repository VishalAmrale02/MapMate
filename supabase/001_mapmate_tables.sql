-- MapMate: own tables only (additive). Nothing in the Hotel Mapping Audit tables is changed.
-- Every mapmate_ table has row-level security ON and NO policies: the browser can never read or write them directly.
-- All access goes through the mapmate_* functions below, which check the session token and the role first.
create extension if not exists pg_trgm with schema extensions;

create table if not exists public.mapmate_users (
  email text primary key check (email = lower(email)),
  name text,
  role text not null default 'user' check (role in ('admin', 'user')),
  status text not null default 'active' check (status in ('active', 'blocked', 'removed')),
  created_at timestamptz not null default now(),
  created_by text,
  updated_at timestamptz,
  updated_by text,
  last_login timestamptz
);

create table if not exists public.mapmate_sessions (
  token uuid primary key default gen_random_uuid(),
  email text not null references public.mapmate_users(email),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_seen timestamptz not null default now(),
  ended_at timestamptz,
  ended_by text,
  user_agent text
);
create index if not exists mapmate_sessions_email on public.mapmate_sessions(email);

create table if not exists public.mapmate_settings (
  key text primary key,
  value jsonb not null,
  updated_by text,
  updated_at timestamptz default now()
);
insert into public.mapmate_settings(key, value) values
  ('daily_limit', '10'), ('admin_daily_limit', '30'), ('queue_limit', '4'), ('per_user_running', '1'),
  ('wait_start_min', '5'), ('wait_done_min', '15'), ('session_days', '90'), ('max_hotels', '4'),
  ('trust_users', '3'), ('trust_ratio', '3')
on conflict (key) do nothing;

create table if not exists public.mapmate_compares (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  email text not null,
  name text,
  mode text not null check (mode in ('dup', 'rej')),
  hotels jsonb not null,             -- parsed hotels as entered (HotelName, Line1, CityName, ...)
  raw jsonb,                         -- the lines as typed, with pasted links
  pair_keys text[] not null,         -- one key per pair (i<j order)
  pairs jsonb not null,              -- [{i, j, key, n:[..], c:[..], a:[..]}]
  kind text not null default 'audit' check (kind in ('audit', 'free', 'reused')),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'free', 'failed', 'reused')),
  reason text,                       -- why the free check was used, or why it was reused
  job_id uuid,                       -- the hidden Compare job in audit_jobs
  verdicts jsonb,                    -- [{pair, verdict, confidence, source}]
  result jsonb,                      -- full audit rows [{verdict, data}] (same as audit_pairs)
  free_result jsonb,                 -- free check per pair [{verdict, confidence, why}]
  previous jsonb,                    -- per pair: the saved earlier result shown next to this one
  previous_of uuid,                  -- "Check again" of this compare
  hidden boolean not null default false,
  deleted_at timestamptz,
  deleted_by text,
  started_at timestamptz,
  finished_at timestamptz,
  search text
);
create index if not exists mapmate_compares_email on public.mapmate_compares(email, created_at desc);
create index if not exists mapmate_compares_job on public.mapmate_compares(job_id);
create index if not exists mapmate_compares_keys on public.mapmate_compares using gin(pair_keys);

create table if not exists public.mapmate_pairs (   -- memory per pair: last result, trust state
  pair_key text primary key,
  n1 text, n2 text, c1 text, c2 text, a1 text, a2 text,
  names text[],
  last_result jsonb,                 -- {verdict, confidence, row, compare_id, email, name, at, kind}
  state text not null default 'none' check (state in ('none', 'trusted', 'disagree', 'admin')),
  trusted_verdict text,
  trusted_at timestamptz,
  trusted_users text[],
  admin_verdict text,
  admin_by text,
  admin_at timestamptz,
  trust_reset_at timestamptz,
  updated_at timestamptz default now()
);
create index if not exists mapmate_pairs_n1 on public.mapmate_pairs using gin (n1 extensions.gin_trgm_ops);
create index if not exists mapmate_pairs_n2 on public.mapmate_pairs using gin (n2 extensions.gin_trgm_ops);

create table if not exists public.mapmate_votes (   -- one vote per user per pair (their latest result or correction)
  pair_key text not null,
  email text not null,
  verdict text not null check (verdict in ('Same', 'Different')),
  source text not null,
  compare_id uuid,
  at timestamptz not null default now(),
  primary key (pair_key, email)
);

create table if not exists public.mapmate_corrections (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  compare_id uuid,
  pair_key text not null,
  pair_no int,
  names text[],
  cities text[],
  verdict text not null check (verdict in ('Same', 'Different', 'Need Manual Check')),
  reason text,
  links jsonb,
  email text not null,
  name text,
  edited_at timestamptz,
  edited_by text,
  removed_at timestamptz,
  removed_by text
);
create index if not exists mapmate_corrections_key on public.mapmate_corrections(pair_key);

create table if not exists public.mapmate_notifications (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  kind text not null,                -- trusted | disagree | challenged
  pair_key text,
  data jsonb,
  seen_by text[] not null default '{}'
);

create table if not exists public.mapmate_feedback (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  email text not null,
  name text,
  text text not null,
  compare_id uuid,
  done_at timestamptz,
  done_by text
);

alter table public.mapmate_users enable row level security;
alter table public.mapmate_sessions enable row level security;
alter table public.mapmate_settings enable row level security;
alter table public.mapmate_compares enable row level security;
alter table public.mapmate_pairs enable row level security;
alter table public.mapmate_votes enable row level security;
alter table public.mapmate_corrections enable row level security;
alter table public.mapmate_notifications enable row level security;
alter table public.mapmate_feedback enable row level security;
revoke all on public.mapmate_users, public.mapmate_sessions, public.mapmate_settings, public.mapmate_compares, public.mapmate_pairs,
  public.mapmate_votes, public.mapmate_corrections, public.mapmate_notifications, public.mapmate_feedback from anon, authenticated;
