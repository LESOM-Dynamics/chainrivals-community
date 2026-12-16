# Self-hosting WatchTower (Community edition)

WatchTower is the open-source (AGPL-3.0) part of ChainRivals. Your contract
evidence, alerts and findings stay on your infrastructure.
Investigator (incident response and fund tracing) is Cloud-only — see [EDITIONS.md](EDITIONS.md).
Prefer Vercel? See [DEPLOY.md](DEPLOY.md#a-vercel--supabase).

## Requirements

- Docker 24+ (or Node 22 + Bun for a bare-metal run)
- A Supabase project: [Supabase Cloud](https://supabase.com) or [self-hosted Supabase](https://supabase.com/docs/guides/self-hosting)
- At least one AI provider key (`OPENAI_API_KEY`, or Claude / Gemini / OpenRouter)
- An explorer key for EVM source (`ETHERSCAN_API_KEY`)

## 1. Configure

```sh
cp .env.example .env
```

Fill in at least: the Supabase variables, `SUPABASE_SERVICE_ROLE_KEY`, one AI key,
`ETHERSCAN_API_KEY`, `CONNECTORS_ENCRYPTION_KEY` and `APP_URL` / `NEXT_PUBLIC_APP_URL`.
Keep `NEXT_PUBLIC_CHAINRIVALS_EDITION=community`. Every variable is described in
[ENV_SETUP.md](ENV_SETUP.md).

## 2. Database

Apply the migrations in `supabase/migrations/` to your project:

```sh
supabase link --project-ref <ref>
supabase db push
```

Without the Supabase CLI (for example on a self-hosted Postgres), apply every file in
`supabase/migrations/` in name order with `psql -v ON_ERROR_STOP=1 -f <file>`. Every
migration is safe to run again, so after an upgrade you can re-apply the whole folder.

## 3. Run

```sh
docker compose up -d --build
curl http://localhost:8080/api/health   # → "status": "ready", "edition": "community"
```

For a public install, put it behind a TLS reverse proxy (Caddy, nginx, Traefik), set
`APP_URL` / `NEXT_PUBLIC_APP_URL` to the HTTPS origin and rebuild. Then run the
[smoke test](DEPLOY.md#smoke-test).

`NEXT_PUBLIC_*` values are baked in at build time, so rebuild after changing them.

### Security Lab fork simulations (optional)

```sh
ANVIL_FORK_URL=https://<mainnet-rpc> EVM_FORK_RPC_URL=http://anvil:8545 \
  docker compose --profile lab up -d --build
```

### Sandboxed Foundry PoCs (optional)

```sh
CHAINRIVALS_RUNNER_TOKEN=$(openssl rand -hex 32)   # put in .env
CHAINRIVALS_RUNNER_URL=http://runner:8787          # put in .env
SANDBOX_RELAY_BASE_URL=http://watchtower:8080      # put in .env (keeps RPC keys out of sandboxes)
docker compose --profile lab up -d --build
```

See [SANDBOXES.md](SANDBOXES.md).

### Scheduled jobs

On Vercel, crons come from `vercel.json`. When self-hosting, call the connector
delivery job yourself, for example with host cron:

```cron
0 * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" http://localhost:8080/api/cron/connector-deliveries
```

### Updating

```sh
git pull
supabase db push                 # apply any new migrations first
docker compose up -d --build
```

## 4. Escalating incidents

When an alert shows funds moving, **Escalate to ChainRivals Investigator** in Threat
Monitor opens a case on ChainRivals Cloud with the alert attached. Point it at your
Cloud workspace with `NEXT_PUBLIC_CHAINRIVALS_CLOUD_URL`.

## Managed hosting

If you'd rather not run it yourself, ChainRivals Cloud hosts WatchTower for you and
adds Investigator, SLAs and on-call alerting.

## AGPL reminder

If you modify WatchTower and let others use it over a network, AGPL-3.0 §13 requires
you to offer them your modified source.
