# ChainRivals Signal (Briefs)

Lightweight Web3 security publication under `/briefs`.

## Setup

1. Apply migration `supabase/migrations/20261124100000_briefs_signal.sql`.
2. Set env (see `.env.example`):
   - `RESEND_API_KEY` + `BRIEFS_FROM_EMAIL` for confirm emails
   - `BRIEFS_ADMIN_EMAILS` (comma-separated) for studio bootstrap
   - or set `profiles.platform_role` to `editor` / `admin`
3. Deploy on the Vercel Next.js path (not static export) so APIs and newsletter work.

## Surfaces

| Path | Role |
|------|------|
| `/briefs` | Public home (SSR, ISR 1h) |
| `/briefs/[slug]` | Article |
| `/briefs/category/[slug]` | Category hub |
| `/briefs/feed.xml` | RSS |
| `/briefs/studio` | Editor dashboard |
| `/briefs/studio/articles/[id]` | Markdown editor (`new` to create) |
| `/briefs/studio/subscribers` | Subscriber list + CSV |

## Publishing

Editors sign in → Studio → draft Markdown → Publish. Publish triggers `revalidatePath` for Signal pages and the sitemap.

Hero images are HTTPS URLs (no Storage bucket in v1).

## Newsletter

Double opt-in: subscribe → confirm email → `active`. Unsubscribe via tokenized `/briefs/unsubscribe?token=…`. Without `RESEND_API_KEY`, the server logs the confirm link.
