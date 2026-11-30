-- Sandbox runs (Security Lab Foundry PoCs, Investigator exploit replays).
-- Each row is an evidence record: inputs, provider, isolation report, forge results and
-- a sha256 evidence hash. Written by the server (service role) only.

create table if not exists public.sandbox_runs (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  org_id uuid references public.organizations (id) on delete set null,
  module_id text not null default 'watchtower' check (module_id in ('watchtower', 'investigator')),
  provider_id text not null,
  template text not null,
  chain_id text not null,
  fork_block text,
  target text,
  hypothesis_id text,
  outcome text not null check (outcome in ('vulnerable', 'not_reproduced', 'replayed', 'inconclusive', 'error')),
  evidence_hash text,
  request jsonb not null default '{}'::jsonb,
  result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists sandbox_runs_user_created_idx on public.sandbox_runs (user_id, created_at desc);
create index if not exists sandbox_runs_target_idx on public.sandbox_runs (chain_id, target);

alter table public.sandbox_runs enable row level security;

drop policy if exists "Users can read own sandbox runs" on public.sandbox_runs;
create policy "Users can read own sandbox runs"
  on public.sandbox_runs for select
  using (auth.uid() = user_id);

revoke insert, update, delete on public.sandbox_runs from anon, authenticated;
