-- Plans, monitored contracts and account governance (Community + Cloud).
--
-- 1. profiles.tier gains the Protocol and Enterprise plans.
-- 2. Accounts can be suspended and given per-account quota overrides by a platform admin.
-- 3. Sandbox runs are metered in usage / anon_usage.
-- 4. Users can register contracts to monitor; matching Threat Monitor alerts are recorded.

-- 1. Plans --------------------------------------------------------------------
alter table public.profiles drop constraint if exists profiles_tier_check;
alter table public.profiles
  add constraint profiles_tier_check check (tier in ('free', 'pro', 'protocol', 'enterprise'));

-- 2. Governance ---------------------------------------------------------------
alter table public.profiles add column if not exists suspended_at timestamptz;
alter table public.profiles add column if not exists suspended_reason text;
alter table public.profiles add column if not exists quota_overrides jsonb;

-- Profiles are written by the server only (20261118000000 removed the user update policy).
-- Defence in depth: even if a user-level update policy is added later, users can never
-- change their own plan, suspension, quota overrides or platform role.
create or replace function public.protect_profile_governance_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    new.tier := old.tier;
    new.suspended_at := old.suspended_at;
    new.suspended_reason := old.suspended_reason;
    new.quota_overrides := old.quota_overrides;
    new.platform_role := old.platform_role;
  end if;
  return new;
end;
$$;

drop trigger if exists protect_profile_governance_columns on public.profiles;
create trigger protect_profile_governance_columns
  before update on public.profiles
  for each row execute function public.protect_profile_governance_columns();

-- 3. Sandbox run metering -----------------------------------------------------
alter table public.usage drop constraint if exists usage_event_type_check;
alter table public.usage
  add constraint usage_event_type_check
  check (event_type in ('scan', 'ai_analysis', 'web_research', 'sandbox_run'));

alter table public.anon_usage drop constraint if exists anon_usage_event_type_check;
alter table public.anon_usage
  add constraint anon_usage_event_type_check
  check (event_type in ('scan', 'ai_analysis', 'web_research', 'sandbox_run'));

-- 4. Monitored contracts ------------------------------------------------------
create table if not exists public.monitored_contracts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  chain text not null,
  address text not null,
  label text,
  last_alert_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists idx_monitored_contracts_unique
  on public.monitored_contracts (user_id, chain, lower(address));
create index if not exists idx_monitored_contracts_address
  on public.monitored_contracts (lower(address));

create table if not exists public.monitor_alerts (
  id uuid primary key default gen_random_uuid(),
  monitor_id uuid not null references public.monitored_contracts (id) on delete cascade,
  alert_id text not null,
  severity text,
  alert_type text,
  message text,
  tx_hash text,
  source text,
  observed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (monitor_id, alert_id)
);
create index if not exists idx_monitor_alerts_monitor on public.monitor_alerts (monitor_id, created_at desc);

alter table public.monitored_contracts enable row level security;
alter table public.monitor_alerts enable row level security;

drop policy if exists "Users read own monitored contracts" on public.monitored_contracts;
create policy "Users read own monitored contracts"
  on public.monitored_contracts for select
  using (auth.uid() = user_id);

drop policy if exists "Users read own monitor alerts" on public.monitor_alerts;
create policy "Users read own monitor alerts"
  on public.monitor_alerts for select
  using (exists (
    select 1 from public.monitored_contracts m where m.id = monitor_id and m.user_id = auth.uid()
  ));

-- Writes go through the server (plan limits are enforced there).
revoke insert, update, delete on public.monitored_contracts from anon, authenticated;
revoke insert, update, delete on public.monitor_alerts from anon, authenticated;
