-- Chain Rivals: profiles (tier) and usage tracking for limits
-- Run this in Supabase SQL Editor or via supabase db push

-- Profiles: one row per user (created on first sign-in or by trigger)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  tier text not null default 'free' check (tier in ('free', 'pro')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Usage events: one row per scan or AI analysis (for monthly counting)
create table if not exists public.usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null check (event_type in ('scan', 'ai_analysis')),
  created_at timestamptz not null default now()
);

create index if not exists idx_usage_user_created on public.usage (user_id, created_at);
create index if not exists idx_usage_user_type_created on public.usage (user_id, event_type, created_at);

-- RLS
alter table public.profiles enable row level security;
alter table public.usage enable row level security;

-- Profiles: users can read/update their own; insert on signup
drop policy if exists "Users can read own profile" on public.profiles;
create policy "Users can read own profile" on public.profiles for select using (auth.uid() = id);
drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile" on public.profiles for update using (auth.uid() = id);
drop policy if exists "Users can insert own profile" on public.profiles;
create policy "Users can insert own profile" on public.profiles for insert with check (auth.uid() = id);

-- Usage: users can only insert and read their own rows
drop policy if exists "Users can insert own usage" on public.usage;
create policy "Users can insert own usage" on public.usage for insert with check (auth.uid() = user_id);
drop policy if exists "Users can read own usage" on public.usage;
create policy "Users can read own usage" on public.usage for select using (auth.uid() = user_id);

-- Create profile on signup (trigger)
create or replace function public.handle_new_user()
returns trigger as $$
begin
  insert into public.profiles (id, email)
  values (new.id, new.email)
  on conflict (id) do update set email = excluded.email, updated_at = now();
  return new;
end;
$$ language plpgsql security definer;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
