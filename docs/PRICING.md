# Plans and pricing

The plan catalog lives in one file, [`src/lib/pricing.ts`](../src/lib/pricing.ts). The pricing page (`/pricing`), upgrade prompts, server quotas and the admin console all read from it. Stripe prices are created in Stripe and wired in with env vars ([ENV_SETUP.md](ENV_SETUP.md#7-optional-integrations)); the amounts in Stripe must match the catalog.

## WatchTower plans (Cloud)

| | Free | Pro | Protocol | Enterprise |
|---|---|---|---|---|
| Price | $0 | $99/mo or $79/mo yearly | $499/mo or $417/mo yearly ($5,004/yr) | From $2K/mo, annual |
| Seats | 1 | 3 | 10 | Custom |
| Scans / month | 5 | 50 | 500 (fair use) | 5,000 |
| AI reports / month | 3 | 30 | 300 | 3,000 |
| Deep research / month | 3 | 20 | 150 | 1,000 |
| Sandbox runs / month | 2 | 25 | 250 | 2,000 |
| Monitored contracts | 1 | 10 | 50 | 500 |
| Always-on hosted watchers (Compute) | — | 2 | 10 | 50 |
| Hosted VM minutes / month | — | 600 | 3,000 | 20,000 |
| Compute governance: groups, schedules, approval policies, audit export | — | — | ✓ | ✓ |
| ChainRivals network intel feed | — | ✓ | ✓ | ✓ |
| Linked self-hosted installs ([Cloud Link](CLOUD_LINK.md)) | 1 | 1 | 3 | 20 |
| Buy | — | Self-serve | Self-serve | Sales / admin |

- Limits reset on the 1st of each month (UTC). Server-side enforcement: `src/lib/server/usage.ts` (scans, AI, research, sandbox runs) and `src/lib/server/monitors.ts` (monitored contracts).
- Platform admins can override any limit for one account (`profiles.quota_overrides`) — for design partners, comps and fair-use exceptions.
- Customers on a paid plan change plans in the Stripe customer portal (prorated). Webhooks map the Stripe price back to the plan, so portal switches apply automatically.
- Seats are listed on the pricing page; per-seat enforcement (organisation billing) is not built yet — today every plan applies to one account.

## Investigator (Cloud only)

| Offer | Price | What it includes |
|---|---|---|
| Retainer | $1,500/mo | 3 seats, 5 active cases a month, exploit replay, monitoring |
| Retainer, yearly | $15,000/yr | Same, two months free |
| Incident pass | $7,500 one-time | One case, 30 days of access, no subscription |
| Extra seat | $400/mo | Sales-assisted |

The incident pass can be credited toward an annual retainer (handled by sales).

## Self-hosted installs

The Community edition is free (AGPL-3.0). The same plan limits apply on a self-hosted install: accounts start on Free. Operators can raise limits by editing `src/lib/pricing.ts`, or give an account a plan directly (`update profiles set tier = 'protocol' where email = '…'`). Operators who sell access on their own install set their own Stripe prices and edit `src/lib/pricing.ts` to match.

