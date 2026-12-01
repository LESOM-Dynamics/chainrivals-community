# Auth, quotas, and billing

How accounts work, what each plan includes, and how Stripe plugs in.

## Modes of use

| Mode | What you get | Needs |
| --- | --- | --- |
| **Guest** | Scans + AI with monthly limits enforced per server instance (IP-hashed) | No Supabase |
| **Signed-in (Free)** | Durable quotas, History, wallet or email identity | Supabase + migrations |
| **Pro / Protocol** | Higher limits, more monitored contracts | Stripe + webhook + Supabase profile tier |
| **Enterprise** | Custom limits | Assigned by a platform admin |

Limits (from the plan catalog, `src/lib/pricing.ts`; full table and prices in [PRICING.md](PRICING.md)):

| | Free | Pro | Protocol |
| --- | --- | --- | --- |
| Scans / month | 5 | 50 | 500 |
| AI analyses | 3 | 30 | 300 |
| Web research | 3 | 20 | 150 |
| Sandbox runs | 2 | 25 | 250 |
| Monitored contracts | 1 | 10 | 50 |

Suspended accounts (set by a platform admin) get `403 account_suspended` on metered features.

## Email / password sign-in

Uses Supabase Auth (browser publishable key + server service role for admin paths).

Configure:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- Auth **Site URL** + **Redirect URLs** in the Supabase dashboard

UI: `src/components/auth/AuthDialog.tsx`  
Context: `src/contexts/AuthContext.tsx`

You can also connect Supabase via [Connectors](CONNECTORS.md); env remains bootstrap/fallback.

## Wallet sign-in

Supported ecosystems: **Solana, NEAR, Stellar, Aptos, Sui**.

Flow:

1. Client requests `POST /api/auth/wallet/challenge`
2. User signs a **plain-text** message (NEAR: NEP-413; must be a full-access key)
3. Client posts proof to `POST /api/auth/wallet/verify`
4. Server verifies → issues Supabase session for an internal wallet email

| Piece | Location |
| --- | --- |
| Challenge / secret | `src/lib/server/walletAuth/challenge.ts` |
| Signature verify | `src/lib/server/walletAuth/verify.ts` |
| Session issue | `src/lib/server/walletAuth/session.ts` |

Env:

- `WALLET_AUTH_SECRET` (optional; else derived from service role)
- `WALLET_AUTH_EMAIL_DOMAIN` (default `wallet.chainrivals.app` — not used for real mail)
- `APP_URL` / `NEXT_PUBLIC_APP_URL` must match the origin users browse

**Not the same as scanner wallet connect.** Scanner connect is address-only and does not sign in.

## Quotas

- Server routes check usage before expensive AI work and refund on provider failure where implemented
- Durable counters need Supabase service role + migrations (`usage` / `profiles`)
- Without service role, production quotas reset when instances recycle — not OK for public launch

API: `GET /api/usage`

## Stripe (Pro and Protocol)

Required env (or healthy Stripe Connector install):

```env
STRIPE_SECRET_KEY=
STRIPE_PRICE_ID=          # Pro monthly recurring price id
STRIPE_WEBHOOK_SECRET=
# Optional — each plan/interval without a price is simply not offered
STRIPE_PRICE_ID_YEARLY=
STRIPE_PROTOCOL_PRICE_ID=
STRIPE_PROTOCOL_PRICE_ID_YEARLY=
```

Webhook endpoint: `https://<domain>/api/billing/webhook`

Events:

- `checkout.session.completed`
- `customer.subscription.updated`
- `customer.subscription.deleted`

Also enable the Stripe Customer Portal so users can cancel, with **plan switching** between your Pro and Protocol prices. Existing subscribers change plans there (prorated); the webhook maps the new price back to the plan.

| Route | Purpose |
| --- | --- |
| `POST /api/billing/checkout` | Start Checkout — body `{ plan: "pro" \| "protocol", interval: "month" \| "year" }` |
| `POST /api/billing/portal` | Manage subscription |
| Client | `openBilling()` in `src/lib/billing.ts`; plan picker at `/pricing` |

Upgrade UI stays hidden until all three Stripe vars (or Marketplace equivalent) are configured.

## Security notes

- Service role key bypasses RLS — server only
- Wallet challenges are short-lived and single-use
- Never put Stripe or service-role secrets in `NEXT_PUBLIC_*`
- Migration `20261118000000_wallet_auth_usage_billing.sql` removes client write access that could self-grant Pro — apply it

## Related

- Setup steps: [ENV_SETUP.md](ENV_SETUP.md#3-supabase-accounts-sign-in-quotas)
- Failures: [TROUBLESHOOTING.md](TROUBLESHOOTING.md#wallets-and-auth)
- Release gate: [PRODUCTION.md](PRODUCTION.md)
