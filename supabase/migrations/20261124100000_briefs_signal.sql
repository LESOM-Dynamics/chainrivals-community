-- ChainRivals Signal (Briefs): lean editorial + newsletter schema

alter table public.profiles
  add column if not exists platform_role text
  check (platform_role is null or platform_role in ('editor', 'admin'));

create table if not exists public.briefs_categories (
  slug text primary key,
  name text not null,
  description text not null default '',
  sort_order int not null default 0
);

create table if not exists public.briefs_articles (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  subtitle text,
  excerpt text not null default '',
  body_md text not null default '',
  status text not null default 'draft'
    check (status in ('draft', 'published', 'archived')),
  category_slug text not null references public.briefs_categories(slug),
  author_name text not null default 'ChainRivals',
  author_bio text,
  confidence text not null default 'analysis'
    check (confidence in ('verified', 'reported', 'analysis', 'opinion', 'announcement')),
  featured boolean not null default false,
  breaking boolean not null default false,
  hero_image_url text,
  hero_alt text,
  seo_title text,
  seo_description text,
  canonical_url text,
  published_at timestamptz,
  reading_time_min int not null default 1,
  tags text[] not null default '{}',
  view_count int not null default 0,
  cta_clicks int not null default 0,
  cta_product text not null default 'none'
    check (cta_product in ('watchtower', 'investigator', 'scanner', 'none')),
  cta_label text,
  cta_href text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_briefs_articles_status_published
  on public.briefs_articles (status, published_at desc nulls last);
create index if not exists idx_briefs_articles_category_published
  on public.briefs_articles (category_slug, published_at desc nulls last);
create index if not exists idx_briefs_articles_tags
  on public.briefs_articles using gin (tags);

create table if not exists public.briefs_subscribers (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  status text not null default 'pending'
    check (status in ('pending', 'active', 'unsubscribed')),
  confirm_token text,
  unsubscribe_token text not null,
  confirmed_at timestamptz,
  source text,
  created_at timestamptz not null default now()
);

create unique index if not exists idx_briefs_subscribers_email_ci
  on public.briefs_subscribers (lower(email));
create index if not exists idx_briefs_subscribers_status
  on public.briefs_subscribers (status, created_at desc);
create index if not exists idx_briefs_subscribers_confirm
  on public.briefs_subscribers (confirm_token)
  where confirm_token is not null;
create index if not exists idx_briefs_subscribers_unsub
  on public.briefs_subscribers (unsubscribe_token);

alter table public.briefs_categories enable row level security;
alter table public.briefs_articles enable row level security;
alter table public.briefs_subscribers enable row level security;

drop policy if exists "Public read briefs categories" on public.briefs_categories;
create policy "Public read briefs categories"
  on public.briefs_categories for select
  using (true);

drop policy if exists "Public read published briefs" on public.briefs_articles;
create policy "Public read published briefs"
  on public.briefs_articles for select
  using (status = 'published');

-- Subscribers: no client policies (service role only)

insert into public.briefs_categories (slug, name, description, sort_order) values
  ('security-briefings', 'Security Briefings', 'Concise summaries of important Web3 security developments.', 10),
  ('threat-intelligence', 'Threat Intelligence', 'Emerging attack patterns, actors, and threat landscapes.', 20),
  ('exploit-breakdown', 'Exploit Breakdown', 'Technical breakdowns of significant blockchain exploits.', 30),
  ('security-research', 'Security Research', 'Original research, investigations, and vulnerability insights.', 40),
  ('ecosystem-watch', 'Ecosystem Watch', 'Security developments across chains, protocols, and DeFi.', 50),
  ('security-guides', 'Security Guides', 'Practical guides for wallets, contracts, and defensive security.', 60),
  ('chainrivals-updates', 'ChainRivals Updates', 'Product announcements and platform developments.', 70)
on conflict (slug) do update set
  name = excluded.name,
  description = excluded.description,
  sort_order = excluded.sort_order;

-- Lightweight sample articles (idempotent by slug)
insert into public.briefs_articles (
  slug, title, subtitle, excerpt, body_md, status, category_slug, author_name,
  confidence, featured, tags, published_at, reading_time_min, cta_product, seo_title, seo_description
) values
(
  'welcome-to-chainrivals-signal',
  'Welcome to ChainRivals Signal',
  'Web3 security intelligence that helps you take action',
  'Signal is ChainRivals'' editorial layer for timely security briefings, exploit lessons, and practical guides.',
  $md$
## What Signal is

ChainRivals Signal publishes concise, credible Web3 security intelligence — not noise.

## How we label confidence

- **Verified** — confirmed incidents and facts
- **Reported** — circulating reports still being validated
- **Analysis** — our technical interpretation
- **Opinion** — commentary
- **Announcement** — official ChainRivals updates

## Take action

When a briefing is relevant to your stack, use WatchTower to monitor threats or Investigator to open a case.

## Sources

Editorial pieces should cite primary sources. Signal does not invent incidents or statistics.
$md$,
  'published',
  'chainrivals-updates',
  'ChainRivals',
  'announcement',
  true,
  array['signal','product','security'],
  now(),
  3,
  'watchtower',
  'Welcome to ChainRivals Signal',
  'Introducing ChainRivals Signal — Web3 security intelligence from the team behind WatchTower and Investigator.'
),
(
  'wallet-approval-hygiene-checklist',
  'Wallet approval hygiene: a practical checklist',
  'Reduce drain risk before the next phishing wave',
  'A short defensive checklist for unlimited approvals, spender reviews, and wallet compartmentalization.',
  $md$
## Why approvals matter

Unlimited token approvals remain a common path from phishing to irreversible loss.

## Checklist

1. Prefer per-transaction allowances when protocols support them.
2. Revoke unused spenders regularly.
3. Separate hot wallets from treasury / cold storage.
4. Treat unexpected signature prompts as hostile until proven otherwise.

## Analysis vs advice

This guide is defensive education. It is not investment advice and does not claim a specific exploit occurred.

## Sources

- Community best practices around ERC-20 allowances
- ChainRivals WatchTower monitoring workflows
$md$,
  'published',
  'security-guides',
  'ChainRivals',
  'analysis',
  false,
  array['wallet','approvals','guides'],
  now(),
  4,
  'scanner',
  'Wallet approval hygiene checklist',
  'Practical wallet approval hygiene for Web3 users — revoke spenders, limit allowances, compartmentalize risk.'
)
on conflict (slug) do nothing;
