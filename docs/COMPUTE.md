# ChainRivals Compute

Run ChainRivals work in a VM on machines you pair: your laptop or desktop, or your own servers. Always-on
watchers can also run on VMs ChainRivals hosts (ChainRivals Cloud, or a self-hosted install linked to it). It's the same idea as Claude Desktop's local VM: a small agent on the machine starts an
isolated Linux VM and runs jobs there.

- **Security Lab PoCs and Investigator replays** use a paired machine as a sandbox provider
  (`chainrivals_compute`), automatically when it is online.
- **Watchers** repeat a job (e.g. scan every block for a case's attacker addresses) and report
  findings to the job log, **Threat Monitor** or the **investigation timeline**.
- **Commands** run once, from the app or from an **AI agent** (MCP `run_on_machine`), with the
  machine owner approving each agent task on the machine.
- **Local files and keys stay local**: jobs reference machine secrets and shared folders by name;
  the values never reach ChainRivals and are redacted from anything the machine reports.

```
 ChainRivals Cloud                          Your machine
 ┌──────────────────────────┐  HTTPS out   ┌────────────────────────────────────────────┐
 │ /api/compute/agent/poll  │◀─────────────│ chainrivals-agent  (tray, dashboard :17781) │
 │ jobs · ops · events      │──────────────▶   │                                         │
 │ (Postgres, SKIP LOCKED)  │  work/results│   ▼                                         │
 └──────────────────────────┘              │ VM: WSL 2 · Lima (vz / QEMU-KVM) · gVisor   │
                                           │   ChainRivals Runner (runner/server.mjs)     │
                                           │   one dir + uid + iptables chain per sandbox │
                                           └────────────────────────────────────────────┘
```

The agent only ever connects **out** (long-poll over HTTPS), so it works behind NAT, home routers
and corporate firewalls, and the machine never exposes a port: the runner inside the VM listens on
`127.0.0.1` of the host only, behind a random token.

## Pair a machine

1. In ChainRivals open **Compute** → **Pair a machine**, choose *My computer* or *A server / VPS*,
   and copy the command for the machine's OS (the code is valid 15 minutes, once).
2. Run it on the machine:

   ```powershell
   # Windows (PowerShell)
   & ([scriptblock]::Create((irm https://<your-app>/install-agent.ps1))) ABCD-EFGH
   ```
   ```sh
   # macOS / Linux
   curl -fsSL https://<your-app>/install-agent.sh | sh -s -- ABCD-EFGH
   ```

   The script downloads `chainrivals-agent` (checked against `SHA256SUMS`), pairs it, and installs
   it to start at login (Windows logon task, macOS launch agent, systemd user service) or at boot
   (`--server-mode` / root: systemd system service).
3. The machine appears in **Compute**. The first start creates the VM and installs Node, Foundry,
   forge-std and common solc builds in it (a few minutes, once).

Manual install: download the binary for your OS from the Compute page and run
`chainrivals-agent pair <CODE> --server https://<your-app>`.

## VM backends

`chainrivals-agent doctor` shows what a machine supports. `auto` picks the strongest available:

| OS | Backend | Isolation | Needs |
| --- | --- | --- | --- |
| Windows 10/11 | **WSL 2** — a dedicated `ChainRivals-Compute` distro (Ubuntu 24.04, verified against Canonical's SHA256SUMS) in WSL's Hyper-V VM. Windows drives are not mounted, interop is off (no `.exe`, no Windows PATH) | VM | `wsl --install --no-distribution` (admin, once) |
| macOS 13+ | **Lima** with Apple Virtualization (`vmType: vz`), no host folders mounted, only the runner port forwarded to `127.0.0.1` | VM | `brew install lima` |
| Linux with KVM | **Lima** with QEMU/KVM (same profile) | VM | Lima + QEMU, `/dev/kvm` |
| Linux servers / hosted pool | **Docker** running the runner image; with gVisor (`runsc`) each container gets its own user-space kernel | gVisor (or container) | Docker (+ [gVisor](https://gvisor.dev/docs/user_guide/install/)) |
| Development | `process`: the runner directly on the host, no VM. Refused unless `allowUnsafeProcessBackend` is set | none | — |

Force one with `chainrivals-agent config set backend wsl2|lima|docker`. Size the VM with
`config set vmCpus 4` and `config set vmMemoryGiB 8`. The Docker backend builds the runner image
locally the first time, or pulls a published one: `config set runnerImage ghcr.io/<owner>/chainrivals-runner:latest`.

Inside the VM every sandbox gets its own directory, its own unprivileged uid and its own iptables
chain (`RUNNER_EGRESS_MODE=iptables`), so the machine reports **dynamic** egress control: setup can
download the toolchain, then the run is locked to the read-only RPC relay. A paired machine is
outside ChainRivals' control, so PoCs only ever get the relay, never a keyed RPC URL (the
provider is `requiresRelay`), and the relay must be reachable from the machine (`APP_URL` as a public
https URL, or `SANDBOX_RELAY_BASE_URL`).

## Machine settings (Compute page)

| Setting | Default | Meaning |
| --- | --- | --- |
| Take jobs | on | Off = paused: the machine keeps its VM but gets no new work |
| Runs | Security Lab, Investigator, AI agents | Which modules may use this machine |
| Allow AI agent tasks | **off** | Lets API-key agents run commands here (`run_on_machine`) |
| Ask me before each agent task | **on** | Each agent task waits on the machine until someone approves it in the tray / dashboard or with `chainrivals-agent approve <job>`; unanswered after 10 min = denied |
| Remove machine | — | Revokes its token (the agent stops) and cancels its jobs |

Only workspace owners/admins pair machines; owners/admins and the person who paired a machine
change it and run commands on it. Every member's Security Lab and Investigator runs may use the
workspace's machines.

## On the machine

```
chainrivals-agent status                 pairing, VM and service status
chainrivals-agent ui                     open the local dashboard (approvals, jobs, logs)
chainrivals-agent approve <JOB> | deny <JOB>
chainrivals-agent secrets set MAINNET_RPC_URL        (value read from stdin; never leaves the machine)
chainrivals-agent shares add contracts ~/code/protocol   (jobs that ask for "contracts" get a copy)
chainrivals-agent vm reset               delete the VM (recreated on next start)
chainrivals-agent service install|uninstall
chainrivals-agent unpair
```

The **tray icon** (desktop) shows the state, the number of running jobs and agent tasks waiting for
approval, and opens the dashboard when a new one arrives. The **dashboard** is served on
`127.0.0.1:17781` only, behind a random token; approving needs that token in a header, so a link
or another website can't approve anything.

**Secrets** are injected as environment variables into the jobs that name them and redacted
(`[secret:NAME]`) from output, results and findings before anything is sent. An AI agent's task may
read a secret only if a person approved it on the machine. With `allowSecretHosts`, a job may reach
the hosts of the URL secrets it uses (how the address watch reaches your RPC) without ChainRivals
ever learning the URL.

**Shared folders** are copied into the job's sandbox as text files (no `.git`, `node_modules`,
`out`, `cache`; binaries and files over 1 MB skipped; 20 MB max) under `shares/<name>/`. The VM
itself never mounts your folders.

## Jobs

```jsonc
// POST /api/compute/jobs
{
  "kind": "watch",                       // or "command"
  "machineId": "…",                      // default: least busy online machine
  "name": "Treasury outflows",
  "command": "node watch.mjs",
  "files": [{ "path": "watch.mjs", "content": "…" }],
  "egress": { "mode": "allowlist", "domains": ["api.etherscan.io"] },   // default: deny-all
  "secretRefs": ["MAINNET_RPC_URL"],
  "allowSecretHosts": true,
  "shareRefs": ["contracts"],
  "intervalSeconds": 60,                 // watchers, ≥ 30
  "sink": { "type": "monitor", "monitorId": "…" }   // or investigation / events
}
```

A job reports findings by printing lines like
`::finding::{"title":"Outgoing transfer","severity":"high","txHash":"0x…","key":"0x…"}`. Repeats
(same `key`, or title + tx) are dropped. Sinks: `monitor` adds a Threat Monitor alert for a
monitored contract of the workspace; `investigation` adds an entry to the case timeline (Cloud).

**Address watch preset** (Compute → Run / watch → *Watch addresses*, or **Investigator → Wallets →
Watch from your machine**): scans each new block with the machine's own RPC for native transfers
from or to the addresses and ERC-20 `Transfer` events out of them. Store the RPC first:
`chainrivals-agent secrets set MAINNET_RPC_URL`.

Watchers are leased to a machine: if it stops reporting for 90 s, the watcher goes back to the
queue for another machine of the workspace (unless it was created for a specific machine). When the
agent stops cleanly (restart, update, reboot) it hands its watchers back at once, so they resume as
soon as a machine polls again; other jobs running at that moment end as cancelled.

**Slots.** A machine runs up to `2 × vmCpus` jobs at once (2 by default, at most 8). A watcher takes
a slot only while it scans; between scans it does not, so watchers never block commands, PoCs or
agent tasks.

## AI agents (MCP / REST, Cloud)

`list_machines`, `run_on_machine`, `get_machine_job` — see [AGENTS_API.md](AGENTS_API.md). With the
default settings an agent's command waits for approval on the machine; the agent gets
`awaiting_approval` and a `jobId` to poll.

## Always-on on hosted VMs

Your own machines sleep and reboot. For watchers that must never stop, pick **Run on: ChainRivals
hosted VM** (in ChainRivals Cloud) or **Run on: ChainRivals Cloud** (on a self-hosted install linked
to a Cloud workspace, see [CLOUD_LINK.md](CLOUD_LINK.md)) in Compute → Run / watch. Hosted VMs have
their own RPC endpoints and never see your machines' secrets or shared folders. How many watchers
and minutes you get depends on the Cloud plan.

## Releasing the agent

`compute-agent/` is a Bun program compiled into single-file executables (Windows x64, macOS
arm64/x64, Linux x64/arm64) that embed the runner, the VM setup script and the tray helper:

```sh
cd compute-agent && bun install && bun test && bun scripts/build.ts   # → dist/
git tag agent-v0.1.0 && git push origin agent-v0.1.0                  # in the public repo: CI publishes a release
```

The agent is open source and identical in every edition, so it is released once, from the public
repository ([LESOM-Dynamics/chainrivals-community](https://github.com/LESOM-Dynamics/chainrivals-community/releases)).
Community installs and ChainRivals Cloud both download it from there.

`.github/workflows/compute-agent.yml` builds every target, publishes the release with
`SHA256SUMS`, and pushes the runner image to GHCR. The Compute page links
`COMPUTE_AGENT_DOWNLOAD_BASE` (default: the public repository's latest release), which must be
publicly downloadable. For broad distribution, sign the binaries (Windows Authenticode, Apple Developer ID
+ notarization) so SmartScreen and Gatekeeper don't warn.

## Code map

| Path | What |
| --- | --- |
| `supabase/migrations/20261214000000_compute.sql` | Tables and claim functions |
| `src/lib/server/compute/` | Store, poll handler, sandbox provider, job validation, findings sinks, installers |
| `src/app/api/compute/**` | App and agent routes |
| `src/views/Compute.tsx` | Compute page |
| `src/ee/agents/server/compute.ts` | MCP tools (Cloud) |
| `src/ee/investigator/views/LocalWatchPanel.tsx` | Investigator “Watch from your machine” (Cloud) |
| `src/lib/compute/presets.ts` | Address-watch script |
| `compute-agent/` | The agent: CLI, VM backends, runner client, jobs, dashboard, tray, service install |
