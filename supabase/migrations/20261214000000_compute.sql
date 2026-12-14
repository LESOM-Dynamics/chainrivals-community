-- ChainRivals Compute: run sandboxes, watchers and agent tasks in a VM on a machine you pair
-- (your computer, your own server, or a hosted pool). The machine runs `chainrivals-agent`, which
-- connects OUT to ChainRivals (long-poll over HTTPS); nothing connects in to it.
--
-- compute_agents:   one row per paired machine. Only a SHA-256 hash of the agent token is stored.
-- compute_pairings: short-lived one-time codes shown in the app and typed into `chainrivals-agent pair`.
-- compute_jobs:     work for a machine: sandbox sessions (Security Lab / Investigator runs), commands
--                   (agent tasks) and watchers (repeating jobs that report findings).
-- compute_ops:      steps inside a sandbox session (write files, exec, egress, destroy), answered by the agent.
-- compute_events:   logs, findings and status changes reported by the agent for a job.
-- All tables are server-only (service role); the app reads them through /api/compute.

create table if not exists public.compute_agents (
  id uuid primary key default gen_random_uuid(),
  -- null for hosted-pool agents, which serve every org entitled to hosted compute
  org_id uuid references public.organizations (id) on delete cascade,
  paired_by uuid references auth.users (id) on delete set null,
  name text not null,
  kind text not null default 'desktop' check (kind in ('desktop', 'server', 'hosted')),
  platform text,
  arch text,
  hostname text,
  version text,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  token_prefix text not null,
  -- reported by the agent: [{ id, available, isolation, egress, note }]
  backends jsonb not null default '[]'::jsonb,
  active_backend text,
  state text not null default 'starting' check (state in ('starting', 'ready', 'error', 'paused', 'offline')),
  state_message text,
  capacity integer not null default 2 check (capacity between 1 and 32),
  running integer not null default 0,
  egress text check (egress is null or egress in ('dynamic', 'static', 'none')),
  -- settings the owner controls from the app
  paused boolean not null default false,
  allow_agent_tasks boolean not null default false,
  agent_task_approval text not null default 'always' check (agent_task_approval in ('always', 'never')),
  modules text[] not null default array['watchtower', 'investigator', 'agents'],
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create index if not exists idx_compute_agents_org on public.compute_agents (org_id) where revoked_at is null;

create table if not exists public.compute_pairings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  code_hash text not null unique,
  kind text not null default 'desktop' check (kind in ('desktop', 'server')),
  expires_at timestamptz not null,
  used_at timestamptz,
  agent_id uuid references public.compute_agents (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.compute_jobs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  -- set when created for a specific machine, or when an agent claims it
  agent_id uuid references public.compute_agents (id) on delete set null,
  -- 'org' = any of the org's machines, 'hosted' = ChainRivals' hosted pool (Cloud),
  -- 'cloud' = a self-hosted install's job that runs in its linked ChainRivals Cloud workspace (remote_job_id)
  target text not null default 'org' check (target in ('org', 'hosted', 'cloud')),
  remote_job_id text,
  kind text not null check (kind in ('session', 'command', 'watch')),
  name text,
  module text,
  spec jsonb not null default '{}'::jsonb,
  status text not null default 'queued' check (
    status in ('queued', 'awaiting_approval', 'running', 'succeeded', 'failed', 'cancelled', 'denied', 'paused')
  ),
  requires_approval boolean not null default false,
  -- where an approval may happen: on the machine, in the app (Cloud approval policies), or either
  approval_mode text not null default 'machine' check (approval_mode in ('machine', 'cloud', 'either')),
  approved_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz,
  -- what the session reported once created: { workdir, egressEnforcement, backend, isolation }
  session jsonb,
  result jsonb,
  error text,
  lease_expires_at timestamptz,
  -- watchers
  interval_seconds integer check (interval_seconds is null or interval_seconds >= 30),
  next_run_at timestamptz,
  last_run_at timestamptz,
  runs integer not null default 0,
  findings integer not null default 0,
  created_by uuid references auth.users (id) on delete set null,
  created_via text not null default 'app' check (created_via in ('app', 'sandbox', 'agent_api', 'investigator', 'cloud_link')),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index if not exists idx_compute_jobs_queue on public.compute_jobs (org_id, status, created_at) where status in ('queued', 'awaiting_approval', 'running');
create index if not exists idx_compute_jobs_agent on public.compute_jobs (agent_id, status);
create index if not exists idx_compute_jobs_org_recent on public.compute_jobs (org_id, created_at desc);

create table if not exists public.compute_ops (
  id bigint generated always as identity primary key,
  job_id uuid not null references public.compute_jobs (id) on delete cascade,
  op text not null check (op in ('write_files', 'exec', 'set_egress', 'destroy')),
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'sent', 'done', 'error')),
  result jsonb,
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  done_at timestamptz
);
create index if not exists idx_compute_ops_pending on public.compute_ops (job_id, id) where status in ('pending', 'sent');

create table if not exists public.compute_events (
  id bigint generated always as identity primary key,
  job_id uuid not null references public.compute_jobs (id) on delete cascade,
  org_id uuid not null references public.organizations (id) on delete cascade,
  type text not null check (type in ('log', 'finding', 'status')),
  data jsonb not null default '{}'::jsonb,
  -- Findings only: one row per finding per job, so a watcher that restarts or moves machines does not report it again.
  dedupe_key text,
  created_at timestamptz not null default now(),
  unique (job_id, dedupe_key)
);
create index if not exists idx_compute_events_job on public.compute_events (job_id, id);
create index if not exists idx_compute_events_findings on public.compute_events (org_id, created_at desc) where type = 'finding';

alter table public.compute_agents enable row level security;
alter table public.compute_pairings enable row level security;
alter table public.compute_jobs enable row level security;
alter table public.compute_ops enable row level security;
alter table public.compute_events enable row level security;

-- Atomic claims: several agents (and serverless instances) poll at once, so work is handed out
-- with FOR UPDATE SKIP LOCKED. Called by /api/compute/agent/poll with the service role.
create or replace function public.compute_claim_jobs(p_agent uuid, p_limit integer)
returns setof public.compute_jobs
language plpgsql
as $$
declare
  a public.compute_agents%rowtype;
begin
  select * into a from public.compute_agents where id = p_agent and revoked_at is null;
  if not found or a.paused or p_limit < 1 then
    return;
  end if;
  return query
  update public.compute_jobs j
     set agent_id = p_agent,
         status = case when j.requires_approval then 'awaiting_approval' else 'running' end,
         started_at = coalesce(j.started_at, now()),
         lease_expires_at = now() + interval '90 seconds'
   where j.id in (
     select c.id from public.compute_jobs c
      where c.status = 'queued'
        and (c.agent_id = p_agent
             or (c.agent_id is null and c.target = 'org' and a.org_id is not null and c.org_id = a.org_id)
             or (c.agent_id is null and c.target = 'hosted' and a.kind = 'hosted'))
        and (c.next_run_at is null or c.next_run_at <= now())
        and (c.module is null or c.module = any (a.modules) or a.kind = 'hosted')
        and (c.created_via <> 'agent_api' or a.allow_agent_tasks)
      order by c.created_at
      limit p_limit
      for update skip locked)
  returning j.*;
end;
$$;

create or replace function public.compute_claim_ops(p_agent uuid, p_limit integer)
returns setof public.compute_ops
language sql
as $$
  update public.compute_ops o
     set status = 'sent', sent_at = now()
   where o.id in (
     select o2.id from public.compute_ops o2
       join public.compute_jobs j on j.id = o2.job_id
      where j.agent_id = p_agent and o2.status = 'pending'
      order by o2.id
      limit p_limit
      for update of o2 skip locked)
  returning o.*;
$$;

-- Jobs whose machine stopped reporting: watchers go back to the queue, everything else fails.
create or replace function public.compute_expire_leases()
returns integer
language plpgsql
as $$
declare n integer;
begin
  update public.compute_jobs
     set status = case when kind = 'watch' then 'queued' else 'failed' end,
         error = case when kind = 'watch' then error else 'The machine running this job stopped responding.' end,
         agent_id = case when kind = 'watch' and not coalesce((spec->>'pinAgent')::boolean, false) then null else agent_id end,
         finished_at = case when kind = 'watch' then finished_at else now() end,
         lease_expires_at = null
   where status in ('running', 'awaiting_approval') and lease_expires_at < now();
  get diagnostics n = row_count;
  update public.compute_ops o set status = 'error', error = 'The machine running this job stopped responding.', done_at = now()
    from public.compute_jobs j
   where j.id = o.job_id and o.status in ('pending', 'sent') and j.status in ('failed', 'cancelled', 'succeeded');
  return n;
end;
$$;

revoke all on function public.compute_claim_jobs(uuid, integer) from public, anon, authenticated;
revoke all on function public.compute_claim_ops(uuid, integer) from public, anon, authenticated;
revoke all on function public.compute_expire_leases() from public, anon, authenticated;
grant execute on function public.compute_claim_jobs(uuid, integer) to service_role;
grant execute on function public.compute_claim_ops(uuid, integer) to service_role;
grant execute on function public.compute_expire_leases() to service_role;
