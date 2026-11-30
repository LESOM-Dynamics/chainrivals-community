-- Chain Rivals: server-enforced usage, wallet sign-in, and Stripe billing.

-- Tier and usage are now written only by the server (service role). The previous
-- policies let a signed-in user update their own profile row, including `tier`,
-- and insert or skip their own usage rows.
drop policy if exists "Users can update own profile" on public.profiles;
drop policy if exists "Users can insert own profile" on public.profiles;
drop policy if exists "Users can insert own usage" on public.usage;

alter table public.profiles
  add column if not exists wallet_address text,
  add column if not exists wallet_ecosystem text,
  add column if not exists stripe_customer_id text unique,
  add column if not exists stripe_subscription_id text unique,
  add column if not exists subscription_status text;

-- Guest usage, keyed by a salted hash of the client IP (no raw IPs stored).
create table if not exists public.anon_usage (
  id uuid primary key default gen_random_uuid(),
  anon_key text not null,
  event_type text not null check (event_type in ('scan', 'ai_analysis')),
  created_at timestamptz not null default now()
);
create index if not exists idx_anon_usage_key_type_created on public.anon_usage (anon_key, event_type, created_at);
alter table public.anon_usage enable row level security;

-- Single-use wallet sign-in nonces (replay protection).
create table if not exists public.wallet_auth_nonces (
  nonce text primary key,
  created_at timestamptz not null default now()
);
alter table public.wallet_auth_nonces enable row level security;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  insert into public.profiles (id, email, wallet_address, wallet_ecosystem)
  values (
    new.id,
    new.email,
    new.raw_user_meta_data ->> 'wallet_address',
    new.raw_user_meta_data ->> 'wallet_ecosystem'
  )
  on conflict (id) do update set
    email = excluded.email,
    wallet_address = coalesce(excluded.wallet_address, public.profiles.wallet_address),
    wallet_ecosystem = coalesce(excluded.wallet_ecosystem, public.profiles.wallet_ecosystem),
    updated_at = now();
  return new;
end;
$function$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;
