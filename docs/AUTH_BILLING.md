# Auth, quotas, and billing

How accounts work, what is free vs Pro, and how Stripe plugs in.

## Modes of use

| Mode | What you get | Needs |
| --- | --- | --- |
| **Guest** | Scans + AI with monthly limits enforced per server instance (IP-hashed) | No Supabase |
| **Signed-in (Free)** | Durable quotas, History, wallet or email identity | Supabase + migrations |
| **Pro** | Higher limits (`USAGE_LIMITS.pro`) | Stripe + webhook + Supabase profile tier |

Limits (from `src/lib/constants.ts`):

| | Free | Pro |
| --- | --- | --- |
| Scans / month | 5 | 50 |
| AI analyses | 3 | 30 |
| Web research | 3 | 40 |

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

## Stripe (Pro)

Required env (or healthy Stripe Connector install):

```env
STRIPE_SECRET_KEY=
STRIPE_PRICE_ID=          # recurring price id
STRIPE_WEBHOOK_SECRET=
```

Webhook endpoint: `https://<domain>/api/billing/webhook`

Events:

- `checkout.session.completed`
- `customer.subscription.updated`
- `customer.subscription.deleted`

Also enable the Stripe Customer Portal so users can cancel.

| Route | Purpose |
| --- | --- |
| `POST /api/billing/checkout` | Start Checkout |
| `POST /api/billing/portal` | Manage subscription |
| Client | `openBilling()` in `src/lib/billing.ts` |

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
