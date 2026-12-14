-- Cloud Link, self-hosted side: the link from this install to a ChainRivals Cloud workspace.
-- One row (id = 1). The link token is stored encrypted (CONNECTORS_ENCRYPTION_KEY). An install can
-- also be linked with environment variables instead (CHAINRIVALS_CLOUD_LINK_TOKEN), which win.
create table if not exists public.cloud_connection (
  id integer primary key default 1 check (id = 1),
  cloud_url text not null,
  token_enc text not null,
  token_prefix text not null,
  linked_by uuid references auth.users (id) on delete set null,
  linked_at timestamptz not null default now()
);
alter table public.cloud_connection enable row level security;
-- Server only (service role); no client policies.
