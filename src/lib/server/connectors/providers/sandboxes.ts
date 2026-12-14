import type { ConnectorAdapter, ConnectorManifest } from "../types";
import { sandboxHealth, validateSandboxCredentials } from "@/lib/server/sandbox/registry";
import type { SandboxProviderId } from "@/lib/server/sandbox/types";
import { DOCK_EXPERIMENTAL_NOTE } from "@/lib/server/sandbox/providers/dock";
import { isCloudEdition } from "@/lib/edition";

const CAPABILITIES = [
  { id: "sandbox.execute", label: "Run untrusted code in isolated sandboxes", description: "Foundry PoCs, exploit replays, fuzzing" },
];
const MODULES: ConnectorManifest["compatibleModules"] = ["watchtower", "investigator", "agents"];

function sandboxAdapter(
  id: SandboxProviderId,
  manifest: Omit<ConnectorManifest, "id" | "category" | "capabilities" | "compatibleModules" | "authKind" | "scope" | "publisher">
    & { compatibleModules?: ConnectorManifest["compatibleModules"] },
): ConnectorAdapter {
  return {
    manifest: {
      id,
      category: "sandbox",
      capabilities: CAPABILITIES,
      compatibleModules: MODULES,
      authKind: "api_key",
      scope: "org",
      publisher: "ChainRivals",
      ...manifest,
    },
    validateConfig(_config, credentials) {
      return validateSandboxCredentials(id, credentials);
    },
    async healthCheck(credentials) {
      const h = await sandboxHealth(id, credentials);
      return { ok: h.ok, health: h.ok ? "healthy" : "error", message: h.message };
    },
  };
}

export const vercelSandboxAdapter = sandboxAdapter("vercel_sandbox", {
  name: "Vercel Sandbox",
  tagline: "Firecracker microVMs with a runtime domain firewall",
  description:
    "Runs Security Lab PoCs and Investigator exploit replays in ephemeral Vercel Sandbox microVMs. Egress is tightened to the RPC relay after toolchain setup, so untrusted code can't phone home.",
  icon: "Box",
  featured: true,
  docsUrl: "https://vercel.com/docs/vercel-sandbox",
  setupHints: [
    "Create an access token at vercel.com/account/tokens (scope it to the team).",
    "Team ID: Team Settings → General. Project ID: Project Settings → General (any project; sandboxes are billed to it).",
  ],
  credentialFields: [
    { key: "token", label: "Vercel access token", type: "password", required: true },
    { key: "team_id", label: "Team ID", type: "text", required: true, placeholder: "team_…" },
    { key: "project_id", label: "Project ID", type: "text", required: true, placeholder: "prj_…" },
  ],
});

export const e2bAdapter = sandboxAdapter("e2b", {
  name: "E2B",
  tagline: "Secure cloud sandboxes for AI-generated code",
  description:
    "Runs PoCs in E2B Firecracker sandboxes with deny-by-default egress that is narrowed to the RPC relay before untrusted code executes. Optionally point at a custom template with Foundry pre-installed.",
  icon: "Cpu",
  featured: true,
  docsUrl: "https://e2b.dev/docs",
  setupHints: ["Create an API key in the E2B dashboard → API Keys.", "Optional: a template ID with Foundry pre-installed speeds up runs."],
  credentialFields: [
    { key: "api_key", label: "E2B API key", type: "password", required: true, placeholder: "e2b_…" },
    { key: "template", label: "Template (optional)", type: "text", placeholder: "base" },
  ],
});

export const dockerSandboxesAdapter = sandboxAdapter("docker_sandboxes", {
  name: "Docker Sandboxes",
  tagline: "Docker Cloud microVMs, one per run, with a network allowlist",
  description:
    "Runs Security Lab PoCs and Investigator exploit replays in Docker Cloud Sandboxes: each run gets its own microVM with its own kernel, deleted afterwards. Outbound traffic is deny-all except the toolchain hosts and the RPC relay, enforced by Docker outside the VM and fixed at creation (reported as static egress).",
  icon: "Container",
  featured: true,
  docsUrl: "https://docs.docker.com/ai/sandboxes-api/",
  setupHints: [
    "Your Docker account needs Cloud Sandboxes access (pay-as-you-go compute).",
    "Create a personal access token at app.docker.com → Account settings → Personal access tokens, and tick \"Allow Cloud Sandboxes access\".",
    "Optional: an organization UUID to create sandboxes in a Docker organization, an image with Foundry pre-installed, and a size (micro, small, medium, large, xl).",
    "The RPC relay must be on a public HTTPS URL (APP_URL or SANDBOX_RELAY_BASE_URL) so the sandbox can reach it.",
  ],
  credentialFields: [
    { key: "username", label: "Docker ID", type: "text", required: true, placeholder: "your-docker-id" },
    { key: "token", label: "Personal access token", type: "password", required: true, placeholder: "dckr_pat_…" },
    { key: "org", label: "Organization UUID (optional)", type: "text", placeholder: "00000000-0000-0000-0000-000000000000" },
    { key: "image", label: "Image (optional)", type: "text", placeholder: "buildpack-deps:bookworm-curl" },
    { key: "size", label: "Size (optional)", type: "text", placeholder: "small" },
  ],
});

export const daytonaAdapter = sandboxAdapter("daytona", {
  name: "Daytona",
  tagline: "Fast, ephemeral dev sandboxes",
  description:
    "Runs PoCs in ephemeral Daytona sandboxes. Daytona fixes the domain allowlist at creation, so the toolchain hosts and the RPC relay share one allowlist (reported as static egress).",
  icon: "Server",
  docsUrl: "https://www.daytona.io/docs",
  setupHints: ["Create an API key at app.daytona.io → Keys.", "Optional: an image with Foundry pre-installed (e.g. your own build of runner/Dockerfile)."],
  credentialFields: [
    { key: "api_key", label: "Daytona API key", type: "password", required: true },
    { key: "api_url", label: "API URL (optional)", type: "url", placeholder: "https://app.daytona.io/api" },
    { key: "target", label: "Region / target (optional)", type: "text", placeholder: "us" },
    { key: "image", label: "Image (optional)", type: "text", placeholder: "ghcr.io/your-org/foundry-sandbox:latest" },
  ],
});

export const railwayRunnerAdapter = sandboxAdapter("railway_runner", {
  name: "Railway",
  tagline: "Host the open-source ChainRivals Runner on Railway",
  description:
    "Deploy the ChainRivals Runner (runner/ in the repo — Foundry, forge-std and common solc builds baked in) as a Railway service and connect it here. Each sandbox gets its own directory and unprivileged uid; Railway does not offer per-sandbox egress control, so egress is reported as unenforced.",
  icon: "TrainFront",
  featured: true,
  docsUrl: "https://docs.railway.com/guides/dockerfiles",
  setupHints: [
    "Railway → New Project → Deploy from GitHub repo → set Root Directory to /runner (railway.json is picked up).",
    "Add variable RUNNER_TOKEN (32+ random chars), generate a public domain, then paste the URL + token here.",
  ],
  credentialFields: [
    { key: "url", label: "Runner URL", type: "url", required: true, placeholder: "https://chainrivals-runner.up.railway.app" },
    { key: "token", label: "RUNNER_TOKEN", type: "password", required: true },
  ],
});

export const chainrivalsRunnerAdapter = sandboxAdapter("chainrivals_runner", {
  name: "ChainRivals Runner (self-hosted)",
  tagline: "Your own sandbox runner — Docker, Fly.io, Render or a VPS",
  description:
    "Run sandboxes on your own infrastructure with the open-source ChainRivals Runner. With NET_ADMIN (docker compose profile `lab`) it enforces per-sandbox egress via iptables; contract code never leaves your servers.",
  icon: "Container",
  docsUrl: "https://github.com/LESOM-Dynamics/chainrivals-community/blob/main/docs/SANDBOXES.md",
  setupHints: [
    "docker compose --profile lab up -d runner (see docs/SANDBOXES.md), or build runner/Dockerfile on Fly.io / Render.",
    "Use the same RUNNER_TOKEN here. Internal URLs (http://runner:8787) work when ChainRivals runs in the same compose network.",
  ],
  credentialFields: [
    { key: "url", label: "Runner URL", type: "url", required: true, placeholder: "http://runner:8787" },
    { key: "token", label: "RUNNER_TOKEN", type: "password", required: true },
  ],
});

export const locciAdapter = sandboxAdapter("locci", {
  name: "Locci Box",
  tagline: "Long-lived microVMs for agents, with a persistent /workspace",
  description:
    "Runs PoCs in Locci microVMs. Each account gets one warm box (Foundry, solc and forge-std stay installed) and every run gets its own directory, deleted afterwards. Locci boxes have open outbound internet and no per-box firewall yet, so ChainRivals only runs them with the read-only RPC relay: your RPC key never enters the box (egress reported as unenforced). Confidential runs (custom source, Investigator) never use Locci Cloud.",
  icon: "Box",
  featured: true,
  docsUrl: "https://box.locci.cloud",
  setupHints: [
    "Create an API key at box.locci.cloud (or: npm i -g @locci/box && loccibox login, then loccibox keys create).",
    "ChainRivals must be reachable over public https (APP_URL) so the box can use the RPC relay.",
  ],
  credentialFields: [
    { key: "api_key", label: "Locci API key", type: "password", required: true },
    { key: "url", label: "API URL (optional)", type: "url", placeholder: "https://box.locci.cloud" },
    { key: "pool", label: "Warm pool (on/off, optional)", type: "text", placeholder: "on" },
  ],
});

export const locciSelfHostedAdapter = sandboxAdapter("locci_self_hosted", {
  name: "Locci Box (self-hosted microVMs)",
  tagline: "Your own microVM sandboxes — Locci on microsandbox, on a KVM host",
  description:
    "Deploy Locci (MIT, built on microsandbox/libkrun) on your own Linux server with KVM and connect it here: hardware-isolated microVMs on your infrastructure, with the same warm pool as Locci Cloud. Use it as the microVM failover for Locci Cloud. Egress is reported as unenforced (Locci blocks host networks but not the internet), so confidential runs skip it unless you firewall the host and set SANDBOX_EGRESS_ATTESTED=locci_self_hosted.",
  icon: "Container",
  docsUrl: "https://github.com/miketeddyomondi/locci-box",
  setupHints: [
    "On a Linux host with /dev/kvm: deploy locci-box (see its docs/DEPLOYMENT.md), create an API key, and expose it over https.",
    "Locci refuses private networks from inside boxes, so the RPC relay must be on a public URL (APP_URL or SANDBOX_RELAY_BASE_URL).",
  ],
  credentialFields: [
    { key: "url", label: "Locci URL", type: "url", required: true, placeholder: "https://locci.your-domain.com" },
    { key: "api_key", label: "Locci API key", type: "password", required: true },
    { key: "pool", label: "Warm pool (on/off, optional)", type: "text", placeholder: "on" },
  ],
});

export const dockAdapter = sandboxAdapter("dock", {
  name: "Dock",
  tagline: "Self-hosted microVMs for agents (pre-release)",
  description:
    "Runs Security Lab PoCs in Dock machines on your own control plane: Firecracker or gVisor on an enrolled Linux host, QEMU on a laptop. Each run gets a fresh machine, deleted afterwards. Dock leaves outbound internet open by default, so egress is reported as unenforced and ChainRivals only runs it with the read-only RPC relay. Confidential runs (custom source) skip it unless you firewall the host and set SANDBOX_EGRESS_ATTESTED=dock.",
  icon: "Box",
  stability: "experimental",
  stabilityNote: `${DOCK_EXPERIMENTAL_NOTE} Not available for Investigator.`,
  // Experimental: never used for Investigator evidence.
  compatibleModules: ["watchtower", "agents"],
  docsUrl: "https://github.com/LESOM-Dynamics/chainrivals-community/blob/main/docs/SANDBOXES.md#dock-experimental",
  setupHints: [
    "Self-host the Dock control plane (git clone https://github.com/usedock/dock, then deploy/self-host/setup.sh --host) on a Linux host with KVM. Run `dock doctor` to check the host.",
    "Create an API key (Developers → API keys) and copy your workspace ID.",
    "Dock blocks private networks from inside machines, so the RPC relay must be on a public URL (APP_URL or SANDBOX_RELAY_BASE_URL).",
  ],
  credentialFields: [
    { key: "url", label: "Dock control plane URL", type: "url", required: true, placeholder: "http://localhost:8088" },
    { key: "api_key", label: "Dock API key", type: "password", required: true },
    { key: "workspace_id", label: "Workspace ID", type: "text", required: true, placeholder: "00000000-0000-0000-0000-000000000000" },
    { key: "image", label: "Image (optional)", type: "text", placeholder: "ubuntu-24.04" },
    { key: "environment", label: "Dock environment (optional)", type: "text", placeholder: "chainrivals" },
  ],
});

export const sandboxAdapters: ConnectorAdapter[] = [
  vercelSandboxAdapter,
  e2bAdapter,
  dockerSandboxesAdapter,
  daytonaAdapter,
  locciAdapter,
  locciSelfHostedAdapter,
  railwayRunnerAdapter,
  chainrivalsRunnerAdapter,
  // Experimental providers are only offered to self-hosted Community installs.
  ...(isCloudEdition() ? [] : [dockAdapter]),
];
