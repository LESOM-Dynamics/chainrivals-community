# Install telemetry

Self-hosted ChainRivals installs send **one anonymous heartbeat a day** so the maintainers can see how many installs are running, which versions are in use, and which features people configure. It is deliberately minimal and easy to turn off.

## Turn it off

Set either of these and restart (or redeploy):

```sh
CHAINRIVALS_TELEMETRY=off   # also accepts 0, false, no, disabled
DO_NOT_TRACK=1              # the cross-tool convention, also respected
```

`GET /api/health` shows the current state: `"telemetry": { "heartbeat": "on" | "off", "reason": … }`.

It is also off automatically outside production (`NODE_ENV` ≠ `production`, so never in `bun run dev` or tests) and on ChainRivals Cloud itself.

## Exactly what is sent

```json
{
  "schema": 1,
  "installId": "3f1c…(32 hex characters)",
  "version": "3.0.0",
  "edition": "community",
  "deploy": "docker",
  "nodeMajor": 22,
  "trigger": "cron",
  "features": {
    "supabase": true,
    "stripe": false,
    "aiProviders": 2,
    "threatFeeds": true,
    "forkSimulation": false,
    "sandboxProviders": ["runner"],
    "connectorsVault": true,
    "cloudEscalation": false
  }
}
```

- **installId** is a one-way SHA-256 hash of your app URL, Supabase URL and connector encryption key. It is stable for your install, but it cannot be turned back into those values, and because it includes a secret it cannot be guessed from your public URL.
- **features** are yes/no flags (and a count of AI providers) taken from which environment variables are set. Values are never read or sent.
- **deploy** is `docker` (the provided image sets `CHAINRIVALS_DEPLOY=docker`), `vercel`, or `node`.

**Never sent:** URLs or domains, IP-derived data, user or account counts, emails, wallet or contract addresses, scan results, alerts, connector names, API keys or any other credential. The receiving side does not store IP addresses.

## When it is sent

- Long-running servers (Docker, `next start`): about a minute after start, then every 24 hours (`src/instrumentation.ts`).
- Serverless deployments (Vercel): from the scheduled `/api/cron/connector-deliveries` job.
- At most once per ~23 hours per server process; a failed send is not retried until the next window. It never blocks requests (5-second timeout).

The code is short and readable: sender [`src/lib/server/telemetry/heartbeat.ts`](../src/lib/server/telemetry/heartbeat.ts).

## Where it goes

`<NEXT_PUBLIC_CHAINRIVALS_CLOUD_URL>/api/telemetry/heartbeat` (ChainRivals Cloud by default). Point it somewhere else with `CHAINRIVALS_TELEMETRY_URL`, for example your own collector. An install never reports to itself.

