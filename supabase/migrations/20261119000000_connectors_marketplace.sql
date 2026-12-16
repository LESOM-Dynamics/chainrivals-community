-- ChainRivals Connectors Marketplace: orgs, installations, grants, events, research.

create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.organization_members (
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'member')),
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index if not exists idx_org_members_user on public.organization_members (user_id);

create table if not exists public.connector_installations (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('system', 'org')),
  org_id uuid references public.organizations(id) on delete cascade,
  provider_id text not null,
  status text not null default 'connecting'
    check (status in ('connecting', 'connected', 'error', 'disabled')),
  config jsonb not null default '{}'::jsonb,
  credentials_encrypted text,
  health text not null default 'unknown'
    check (health in ('unknown', 'healthy', 'degraded', 'error', 'env_fallback')),
  last_error text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint connector_installations_org_scope check (
    (scope = 'system' and org_id is null) or (scope = 'org' and org_id is not null)
  )
);
create unique index if not exists idx_connector_system_provider
  on public.connector_installations (provider_id) where scope = 'system' and status <> 'disabled';
create unique index if not exists idx_connector_org_provider
  on public.connector_installations (org_id, provider_id) where scope = 'org' and status <> 'disabled';
create index if not exists idx_connector_installations_provider
  on public.connector_installations (provider_id);

create table if not exists public.connector_grants (
  id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references public.connector_installations(id) on delete cascade,
  module_id text not null,
  capabilities text[] not null default '{}',
  created_at timestamptz not null default now(),
  unique (installation_id, module_id)
);

create table if not exists public.connector_events (
  id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references public.connector_installations(id) on delete cascade,
  external_id text,
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create unique index if not exists idx_connector_events_idempotent
  on public.connector_events (installation_id, external_id)
  where external_id is not null;
create index if not exists idx_connector_events_created
  on public.connector_events (installation_id, created_at desc);

create table if not exists public.research_hits (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references public.organizations(id) on delete cascade,
  provider_id text not null,
  url text not null,
  title text not null default '',
  snippet text not null default '',
  published_at timestamptz,
  retrieved_at timestamptz not null default now(),
  verification_status text not null default 'unverified_web'
    check (verification_status = 'unverified_web'),
  score double precision,
  exploit_ref text,
  entities jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_research_hits_org_retrieved
  on public.research_hits (org_id, retrieved_at desc);
create unique index if not exists idx_research_hits_org_url
  on public.research_hits (org_id, url) where org_id is not null;

create table if not exists public.investigations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  title text not null,
  severity text not null default 'info'
    check (severity in ('critical', 'high', 'medium', 'low', 'info')),
  status text not null default 'open'
    check (status in ('open', 'investigating', 'resolved', 'dismissed')),
  summary text,
  evidence jsonb not null default '[]'::jsonb,
  external_refs jsonb not null default '[]'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_investigations_org_updated
  on public.investigations (org_id, updated_at desc);

create table if not exists public.connector_delivery_queue (
  id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references public.connector_installations(id) on delete cascade,
  capability text not null,
  payload jsonb not null default '{}'::jsonb,
  attempts integer not null default 0,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'delivered', 'failed')),
  last_error text,
  available_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists idx_delivery_queue_pending
  on public.connector_delivery_queue (status, available_at)
  where status in ('pending', 'failed');

-- Allow web_research usage metering alongside scan / ai_analysis.
alter table public.usage drop constraint if exists usage_event_type_check;
alter table public.usage
  add constraint usage_event_type_check
  check (event_type in ('scan', 'ai_analysis', 'web_research')) not valid; -- re-runnable: later migrations widen and validate it

alter table public.anon_usage drop constraint if exists anon_usage_event_type_check;
alter table public.anon_usage
  add constraint anon_usage_event_type_check
  check (event_type in ('scan', 'ai_analysis', 'web_research')) not valid;

alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.connector_installations enable row level security;
alter table public.connector_grants enable row level security;
alter table public.connector_events enable row level security;
alter table public.research_hits enable row level security;
alter table public.investigations enable row level security;
alter table public.connector_delivery_queue enable row level security;

-- Members can read their orgs; mutations go through service role.
drop policy if exists "Members can read own orgs" on public.organizations;
create policy "Members can read own orgs"
  on public.organizations for select
  using (
    exists (
      select 1 from public.organization_members m
      where m.org_id = organizations.id and m.user_id = auth.uid()
    )
  );

drop policy if exists "Members can read own memberships" on public.organization_members;
create policy "Members can read own memberships"
  on public.organization_members for select
  using (user_id = auth.uid());

drop policy if exists "Members can read org installations" on public.connector_installations;
create policy "Members can read org installations"
  on public.connector_installations for select
  using (
    scope = 'system'
    or exists (
      select 1 from public.organization_members m
      where m.org_id = connector_installations.org_id and m.user_id = auth.uid()
    )
  );

drop policy if exists "Members can read org grants" on public.connector_grants;
create policy "Members can read org grants"
  on public.connector_grants for select
  using (
    exists (
      select 1
      from public.connector_installations i
      left join public.organization_members m on m.org_id = i.org_id
      where i.id = connector_grants.installation_id
        and (i.scope = 'system' or m.user_id = auth.uid())
    )
  );

drop policy if exists "Members can read org research hits" on public.research_hits;
create policy "Members can read org research hits"
  on public.research_hits for select
  using (
    org_id is null
    or exists (
      select 1 from public.organization_members m
      where m.org_id = research_hits.org_id and m.user_id = auth.uid()
    )
  );

drop policy if exists "Members can read org investigations" on public.investigations;
create policy "Members can read org investigations"
  on public.investigations for select
  using (
    exists (
      select 1 from public.organization_members m
      where m.org_id = investigations.org_id and m.user_id = auth.uid()
    )
  );
