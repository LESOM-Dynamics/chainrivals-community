-- Chain Rivals: agent harness run traces
-- Persists a summary + event trace for every agentic run. Optional; the harness
-- degrades gracefully to console-only logging when Supabase is not configured
-- with a service-role key on the server side.

create table if not exists public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  agent text not null,
  ok boolean not null,
  provider text,
  model text,
  input_tokens integer,
  output_tokens integer,
  reasoning_tokens integer,
  latency_ms integer not null,
  error text,
  input jsonb,
  output jsonb,
  events jsonb not null default '[]'::jsonb,
  user_id uuid references auth.users(id) on delete set null,
  request_id text,
  parent_run_id uuid references public.agent_runs(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_agent_runs_agent_created on public.agent_runs (agent, created_at desc);
create index if not exists idx_agent_runs_user_created on public.agent_runs (user_id, created_at desc);
create index if not exists idx_agent_runs_ok_created on public.agent_runs (ok, created_at desc);

-- RLS: users can read only their own runs; server (service role) writes.
alter table public.agent_runs enable row level security;

drop policy if exists "Users can read own agent runs" on public.agent_runs;
create policy "Users can read own agent runs" on public.agent_runs
  for select using (auth.uid() = user_id);
