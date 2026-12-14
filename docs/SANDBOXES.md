# Sandboxes

Security Lab **Step 3** runs Foundry proof-of-concepts in an isolated sandbox against a
fork, so AI findings become *reproduced* findings, not guesses. The same machinery replays
historical exploit transactions for incident reconstruction. Nothing is ever broadcast.

```
Security Lab ──► /api/simulation/foundry ──► SandboxProvider ──► sandbox (forge test)
                                                                     │ --fork-url
                                    read-only RPC relay ◄────────────┘
                      (/api/sandbox/rpc/<run token>) ──► your archive RPC
```

## Providers

Connect one in **Connectors → Sandboxes & Compute** and grant it to **WatchTower** (and/or
**Investigator**). Env variables are a fallback for self-hosters.

| Provider | Isolation | Egress control | Setup |
| --- | --- | --- | --- |
| **Vercel Sandbox** | Firecracker microVM | **Dynamic** — toolchain hosts during setup, then only the RPC relay | Access token + team ID + project ID |
| **E2B** | Firecracker microVM | **Dynamic** — deny-by-default, narrowed after setup | API key (+ optional Foundry template) |
| **Docker Sandboxes** | Docker Cloud microVM (own kernel), one per run | **Static** — deny-all plus `host:443` allow rules fixed at creation, enforced by Docker outside the VM | Docker ID + personal access token with Cloud Sandboxes access (+ optional org UUID, image, size) |
| **Daytona** | Container sandbox | **Static** — one domain allowlist fixed at creation | API key (+ optional image / region) |
| **Locci Box** | microVM (microsandbox / libkrun) | **None** — open internet, host networks blocked; **relay-only**, so no RPC key enters the box | API key |
| **Locci Box (self-hosted)** | microVM on your KVM host | **None** (as above) | Locci URL + API key |
| **Railway** | ChainRivals Runner on Railway | Unenforced (Railway has no per-process firewall); uid-per-sandbox | Deploy `runner/`, paste URL + token |
| **ChainRivals Runner (self-hosted)** | Your container/VM; uid-per-sandbox | **Dynamic** with `RUNNER_EGRESS_MODE=iptables` + `NET_ADMIN` | `docker compose --profile lab up -d runner` |
| **ChainRivals Compute** (your machine) | The VM the agent runs on a machine you paired: WSL 2 (Windows), Apple Virtualization via Lima (macOS), QEMU/KVM via Lima or Docker + gVisor (Linux) | **Dynamic** — the ChainRivals Runner inside the VM applies per-sandbox iptables rules; **relay-only** (the machine is outside ChainRivals' control) | Pair in **Compute** (`/compute`), no connector. Used automatically when online; see [COMPUTE.md](COMPUTE.md) |
| **Dock** ⚠️ *experimental* | Firecracker / gVisor on an enrolled host, QEMU on a laptop | **None** — open internet, private ranges blocked; **relay-only** | Self-hosted Dock control plane URL + API key + workspace ID. Community only, never Investigator |

Every run reports its isolation (provider, egress during setup and run, RPC mode) in the
result and in the stored evidence record.

## Locci Box

[Locci](https://box.locci.cloud) gives each agent a long-lived microVM with a persistent
`/workspace`. The adapter (`src/lib/server/sandbox/providers/locci.ts`) is the only file that
knows Locci's API; everything else uses the `SandboxProvider` contract.

- **Warm pool.** Each account (org, else user) gets **one** box, named `cr-pool-<sha256(key)>`
  so org ids never reach Locci, reused across runs. Foundry, solc builds and the pinned
  forge-std stay installed (`/workspace/.cr-cache`); each run gets its own
  `/workspace/runs/<uuid>`, deleted when the run ends, and run dirs older than 90 minutes
  are swept. Boxes are never shared between accounts. Locci stops an idle box after ~15 min
  and restarts it with its disk on the next run. `pool: off` (or `LOCCI_POOL=off`) gives a
  fresh box per run, deleted afterwards. **Investigator runs are never pooled**: each gets a
  fresh box, so nothing an earlier run left behind can affect case evidence. Concurrent setups on one box are serialized with `flock`.
- **Egress.** Locci boxes reach the internet (host networks blocked) and have no per-box
  firewall, so egress is reported as `unenforced`. Locci (cloud and self-hosted) is
  **relay-only**, like every provider that can't restrict egress (including Runners): if the
  relay isn't reachable (no public `APP_URL` / `SANDBOX_RELAY_BASE_URL`), the run skips it
  instead of handing it a keyed RPC URL. `SANDBOX_ALLOW_DIRECT_RPC=1` overrides; only use it
  with a key-less `SANDBOX_RPC_URL_<chainId>`.
  Locci also refuses private networks from inside boxes, so the relay must be public.
- **Self-hosted microVMs.** Locci is MIT and built on microsandbox: deploy it on a Linux host
  with `/dev/kvm` and connect it as **Locci Box (self-hosted)**. Same adapter, same pool,
  your hardware. It's the natural failover for Locci Cloud.
- **Limits** (Locci defaults): exec ≤ 600 s (setup and test fit), file writes ≤ 5 MiB.

## Docker Sandboxes

[Docker Sandboxes](https://docs.docker.com/ai/sandboxes-api/) runs each sandbox in its own
microVM on Docker-managed infrastructure. ChainRivals drives it with Docker's official SDK
(`@docker/sandboxes`).

- **Setup.** Your Docker account needs Cloud Sandboxes access (pay-as-you-go compute). Create a
  personal access token (Account settings → Personal access tokens) with **Allow Cloud
  Sandboxes access**, then connect **Docker Sandboxes** in Connectors with your Docker ID and
  the token, and grant it to WatchTower and/or Investigator. Or set `DOCKER_SANDBOXES_USERNAME`
  and `DOCKER_SANDBOXES_TOKEN`. `DOCKER_SANDBOXES_ORG` (an organization UUID) creates sandboxes
  in that Docker organization.
- **Runs.** Each run gets a fresh sandbox (size `small`, 2 vCPUs / 4 GiB by default; set
  `micro`…`xl`), deleted when the run ends, with the run's timeout as Docker's lifetime
  backstop. The default image is `buildpack-deps:bookworm-curl` (Debian with curl, tar and CA
  certificates), so the Foundry setup needs no package manager. Set an image with Foundry
  pre-installed, or a prepared image resource (`images/<uid>`), to skip the download.
- **Egress.** The sandbox's network policy is set at creation: deny-all, plus `host:443` allow
  rules for the toolchain hosts and the RPC relay. Docker enforces it outside the VM, so it is
  reported as **static** egress and may run confidential (Investigator) material. The RPC relay
  must be on a public HTTPS URL (`APP_URL` or `SANDBOX_RELAY_BASE_URL`).
- **Check.** "Test sandbox" in Connectors lists your sandboxes with the token; a rejected token
  says which permission is missing.

## Dock (experimental)

> **Experimental.** [Dock](https://github.com/usedock/dock) is pre-release (AGPL-3.0, small
> team), and its API may change. ChainRivals shows it with an **Experimental** badge, names it
> "Dock (experimental)" in runs and evidence, and offers it only in self-hosted Community
> installs. It is never used for Investigator runs, and never in ChainRivals Cloud.

- **Setup.** Self-host the control plane on a Linux host with KVM
  (`git clone https://github.com/usedock/dock && cd dock/deploy/self-host && ./setup.sh --host`;
  `dock doctor` checks the host). Create an API key (Developers → API keys), copy your
  workspace ID, and connect **Dock** in Connectors, or set `DOCK_API_URL`, `DOCK_API_KEY` and
  `DOCK_WORKSPACE_ID`.
- **Runs.** Each run gets a fresh Dock machine (no pooling), deleted when the run ends, with a
  TTL as a backstop. Files are written through exec (base64, chunked under Dock's 64 KiB
  command limit); env is passed per call, never stored on the machine. Exec is capped at 600 s.
- **Egress.** Dock leaves outbound internet open (private ranges blocked). A saved Dock
  environment (`DOCK_ENVIRONMENT`) can carry an HTTPS allowlist, but ChainRivals can't verify
  it, so egress is reported as **unenforced** and the run only uses the read-only RPC relay,
  which must be on a public URL.

## Failover

Without an explicit provider choice, a run starts on the provider with the **strongest egress
control** (dynamic > static > none), then tries the others. Providers of equal strength keep
their order: connector installations first, then env-configured providers. `SANDBOX_PROVIDER`,
when set and available, goes first regardless. `SANDBOX_FAILOVER`:

| Value | Falls back to |
| --- | --- |
| `safe` (default) | providers whose egress control is equal or stronger (dynamic > static > none) |
| `any` | any connected provider |
| `off` | nothing |

A provider picked explicitly (`providerId`) is never failed over. The result's `provider`
says where the run actually happened, and `notes` lists each failed attempt.

## Confidential runs

Every run is classified (`src/lib/server/sandbox/dataClass.ts`) and the class is recorded in
the result and evidence (`isolation.dataClass`, `isolation.dataClassReason`):

| Class | When | Where it may run |
| --- | --- | --- |
| **public** | Built-in templates against public on-chain data (deployed bytecode, verified source, transaction replays) | Any provider. Providers without egress control get the read-only RPC relay only |
| **confidential** | Custom harness source; Investigator runs; runs marked "isn't public" in Security Lab (`dataClass: "confidential"`); everything when `SANDBOX_DATA_CLASS_DEFAULT=confidential` | Only sandboxes that block or limit outbound traffic: E2B, Vercel Sandbox, Daytona, Docker Sandboxes, or a ChainRivals Runner with `RUNNER_EGRESS_MODE=iptables` |

Why: unpublished contract code is the most valuable thing in a sandbox. Leaked, an unfixed
bug can be exploited before launch. And the code under test can steer an AI-written PoC
(prompt injection in comments) into sending it out, so open egress isn't acceptable for it.

- **Fails closed.** Providers that can't block egress (Locci, Dock, Railway) are skipped for
  confidential runs, with the reason in `notes`; failover moves on to an enforcing provider. If
  none is connected, the run stops with an error naming the providers that qualify.
- **Callers can raise, never lower.** `dataClass: "public"` doesn't make custom source or
  Investigator runs public.
- **Runner checked per sandbox.** The Runner reports its real egress control when a sandbox is
  created; an unenforced Runner sandbox is destroyed before any file is written.
- **Operator attestation (self-hosted only).** If you firewall the host yourself (default-deny
  outbound except the RPC relay), list the provider in `SANDBOX_EGRESS_ATTESTED`
  (`locci_self_hosted`, `chainrivals_runner`, `dock`). Third-party clouds (Locci Cloud,
  Railway) can't be attested. Runs record `isolation.egressAttested: true` and run egress as
  "operator-attested (host firewall)". Attestation doesn't relax the direct-RPC rule.

## What a run does

1. Creates a sandbox with egress limited to the toolchain hosts (GitHub releases,
   codeload, soliditylang). Static providers also allow the RPC host here.
2. Writes a Foundry project: `foundry.toml` with **ffi off, no filesystem cheatcodes,
   offline compiles**, forge-std, and the harness.
3. Installs `forge` (pinned `SANDBOX_FOUNDRY_VERSION`, default `stable`) and forge-std
   (`SANDBOX_FORGE_STD_REF`, default `v1.9.7`) only if missing, then compiles
   (offline first, so runners with solc baked in need no network).
4. **Locks egress** to the RPC relay host (dynamic providers) before any harness code runs.
5. `forge test --fork-url <relay> [--fork-block-number N] --json -vvv`, parses results,
   summarizes call traces, and computes a **sha256 evidence hash**.
6. Destroys the sandbox and stores the run in `sandbox_runs` (migration
   `20261126000000_sandbox_runs.sql`).

## Templates

| Template | What it proves | PASS means |
| --- | --- | --- |
| `unprotected_call` | An arbitrary attacker can call a function | Access control is missing |
| `value_extraction` | Attacker's native / ERC-20 balance after a call | Attacker profited |
| `tx_replay` | Forks at a past tx (`vm.createSelectFork(url, tx)`) and `vm.transact`s it, logging balance deltas | Replay succeeded (`replayed`) |
| `custom` | Your forge-std test (only forge-std imports; no ffi/fs/broadcast cheatcodes) | Your exploit assertion held |

Calldata for templates is encoded server-side with viem from a validated signature and
arguments (`ATTACKER` = forge-std `makeAddr("attacker")`); raw input is never spliced into
Solidity.

## RPC: relay vs direct

- **relay** (default when reachable): the sandbox gets a run-scoped, 15-minute token URL on
  ChainRivals. Only read JSON-RPC methods are forwarded; `eth_sendRawTransaction`,
  `anvil_*`, `debug_*` etc. are refused. Your RPC key never enters the sandbox.
  Needs `APP_URL` to be public https, or `SANDBOX_RELAY_BASE_URL` reachable from the
  sandbox (e.g. `http://watchtower:8080` inside docker compose).
- **direct**: the sandbox calls `SANDBOX_RPC_URL_<chainId>` itself. Use a key-less or
  sandbox-scoped endpoint. Providers that can't restrict egress (Locci, Runners) refuse
  direct mode unless `SANDBOX_ALLOW_DIRECT_RPC=1`.

Use an **archive** RPC for historical fork blocks and transaction replays.

## Deploying the ChainRivals Runner

`runner/` is a zero-dependency Node service with Foundry, forge-std and common solc builds
baked in. Each sandbox gets its own directory **and its own unprivileged uid**, a scrubbed
environment (never the runner token), process-group timeouts, output caps and a TTL.

**Railway:** New Project → Deploy from GitHub → Root Directory `/runner` (uses
`runner/railway.json`) → variable `RUNNER_TOKEN` (32+ random chars) → generate a domain →
connect **Railway** in Connectors with the URL + token.

**Docker / Fly.io / Render / VPS:**

```sh
docker build -t chainrivals/runner runner/
docker run -d --cap-add NET_ADMIN -e RUNNER_EGRESS_MODE=iptables \
  -e RUNNER_TOKEN=$(openssl rand -hex 32) -p 8787:8787 chainrivals/runner
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `RUNNER_TOKEN` | — (required, ≥24 chars) | Bearer token ChainRivals uses |
| `RUNNER_EGRESS_MODE` | `none` | `iptables` = per-sandbox egress via uid owner match (needs `NET_ADMIN`) |
| `RUNNER_MAX_SANDBOXES` | `4` | Concurrent sandboxes |
| `RUNNER_MAX_TTL_MS` / `RUNNER_MAX_EXEC_MS` | 15 min / 10 min | Hard limits |

Protocol (v1): `GET /v1/health`, `POST /v1/sandboxes`, `PUT /v1/sandboxes/:id/files`,
`POST /v1/sandboxes/:id/exec`, `PUT /v1/sandboxes/:id/egress`, `DELETE /v1/sandboxes/:id`.

## API

- `GET /api/simulation/foundry?module=watchtower|investigator` → usable providers, templates
- `POST /api/simulation/foundry` → run (signed-in, metered, `authorized: true` required)
- `GET /api/simulation/foundry/runs` → your recent runs (evidence log)
- `POST /api/sandbox/rpc/<token>` → read-only relay (used by sandboxes only)

`maxDuration` is 300s: on Vercel this needs a Pro/Enterprise plan. Typical runs take
1–3 minutes on cold cloud sandboxes and seconds on a warm runner.

## Testing

Unit tests run in `bun run test`. The end-to-end suite runs real forge through a live
runner and relay against a local Anvil chain:

```sh
anvil --port 8547 --chain-id 1 &
# deploy a vulnerable + a protected contract and send one drain tx (see e2e.test.ts header)
RUNNER_TOKEN=e2e-runner-token-0123456789abcdef node runner/server.mjs &
CR_SANDBOX_E2E=1 CR_E2E_LEAKY=0x… CR_E2E_SAFE=0x… CR_E2E_TX=0x… CR_E2E_EOA2=0x… \
  npx vitest run src/lib/server/sandbox
```

The Locci end-to-end suite runs real forge (installed inside each box by `.cr/setup.sh`),
a local Anvil chain and the real relay through the Locci adapter, against a Locci API
emulator (`src/test/locciEmulator.ts`, faithful to Locci's REST semantics but without
microVM isolation). It covers fresh boxes, warm-pool reuse, per-account boxes, failover
and the relay-only rule:

```sh
# needs forge + anvil on PATH
CR_LOCCI_E2E=1 npx vitest run src/lib/server/sandbox/foundry/locci.e2e.test.ts
# restricted networks: CR_E2E_SEED_SVM=~/.svm CR_E2E_FORGE_STD_TARBALL=forge-std.tgz
```

To check a real Locci account, connect it in Connectors (the health check lists your
boxes and warm pool boxes) and run a Security Lab PoC with Locci selected.

## Checking a provider ("Test sandbox")

Security Lab → Step 3 → **Test sandbox** (or `POST /api/sandbox/smoke`) runs a smoke test on
the connected provider without touching any chain:

1. start a sandbox · 2. install Foundry + compile · 3. lock egress (deny-all) ·
4. run a forge test · 5. prove outbound traffic is blocked (`curl https://example.com` must fail) ·
6. destroy

Every step is reported with its timing, so a provider that "works" but does not really
enforce egress shows up as a failed step 5.

### From your own machine

```sh
# put provider credentials in .env (E2B_API_KEY, VERCEL_SANDBOX_*, DAYTONA_API_KEY, LOCCI_*, CHAINRIVALS_RUNNER_*)
bun run sandbox:live                 # every configured provider
bun run sandbox:live -- e2b,daytona  # only these
# also fork Ethereum mainnet and check USDC's admin function is NOT callable by an attacker:
SANDBOX_LIVE_FORK=1 SANDBOX_RPC_URL_1=https://<archive-rpc> bun run sandbox:live
```

## CI

`.github/workflows/ci.yml` runs typecheck, lint (including the open-core import boundary),
unit tests and a production build, plus the sandbox end-to-end job: `scripts/sandbox-e2e.sh`
starts Anvil, deploys vulnerable contracts, starts the runner and runs real forge through
it (works locally too: `bash scripts/sandbox-e2e.sh`).
