import type { EgressEnforcement, SandboxProvider, SandboxProviderId } from "./types";
import { vercelSandboxProvider, vercelSandboxHealth } from "./providers/vercel";
import { e2bProvider, e2bHealth } from "./providers/e2b";
import { daytonaProvider, daytonaHealth } from "./providers/daytona";
import { runnerProvider, runnerHealth } from "./providers/runner";
import { locciProvider, locciHealth, type LocciCredentials } from "./providers/locci";
import { dockProvider, dockHealth, type DockCredentials } from "./providers/dock";
import { dockerSandboxesProvider, dockerSandboxesHealth, type DockerSandboxesCredentials } from "./providers/dockerSandboxes";
import { computeSandboxProvider } from "@/lib/server/compute/provider";
import { isCloudEdition } from "@/lib/edition";

export const SANDBOX_PROVIDER_IDS: SandboxProviderId[] = [
  "vercel_sandbox",
  "e2b",
  "daytona",
  "docker_sandboxes",
  "locci",
  "locci_self_hosted",
  "railway_runner",
  "chainrivals_runner",
  "dock",
  "chainrivals_compute",
];

/** Providers that are pre-release: shown with an "Experimental" badge, never offered in Cloud. */
export const EXPERIMENTAL_SANDBOX_PROVIDERS: ReadonlySet<SandboxProviderId> = new Set(["dock"]);

export const SANDBOX_PROVIDER_NAMES: Record<SandboxProviderId, string> = {
  vercel_sandbox: "Vercel Sandbox",
  e2b: "E2B",
  daytona: "Daytona",
  docker_sandboxes: "Docker Sandboxes",
  railway_runner: "Railway (ChainRivals Runner)",
  chainrivals_runner: "ChainRivals Runner (self-hosted)",
  locci: "Locci Box",
  locci_self_hosted: "Locci Box (self-hosted microVMs)",
  dock: "Dock (experimental)",
  chainrivals_compute: "ChainRivals Compute (your machine)",
};

/**
 * Egress control each provider offers, without needing credentials (used to order
 * choices in the UI and when resolving). Must match each adapter's egressEnforcement;
 * resolve.test.ts checks this.
 */
export const SANDBOX_PROVIDER_EGRESS: Record<SandboxProviderId, EgressEnforcement> = {
  vercel_sandbox: "dynamic",
  e2b: "dynamic",
  daytona: "static",
  docker_sandboxes: "static",
  locci: "none",
  locci_self_hosted: "none",
  railway_runner: "none",
  chainrivals_runner: "none",
  dock: "none",
  // Floor only: each paired machine reports what its VM enforces (see resolve.ts / compute/provider.ts).
  chainrivals_compute: "none",
};

function locciCreds(c: Record<string, string>): LocciCredentials {
  return {
    apiKey: c.api_key,
    apiUrl: c.url || undefined,
    pool: c.pool !== "off",
    maxExecSeconds: c.max_exec_seconds ? Number(c.max_exec_seconds) : undefined,
  };
}

function dockCreds(c: Record<string, string>): DockCredentials {
  return {
    url: c.url,
    apiKey: c.api_key,
    workspaceId: c.workspace_id,
    image: c.image || undefined,
    environment: c.environment || undefined,
  };
}

function dockerSandboxesCreds(c: Record<string, string>): DockerSandboxesCredentials {
  return {
    username: c.username,
    token: c.token,
    org: c.org || undefined,
    image: c.image || undefined,
    size: c.size || undefined,
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function checkUrl(raw: string, label: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && !/^(localhost|127\.|10\.|192\.168\.|runner$|locci$)/.test(u.hostname) && process.env.NODE_ENV === "production") {
      return `${label} must use https.`;
    }
    return null;
  } catch {
    return `${label} is not a valid URL.`;
  }
}

export function isSandboxProviderId(id: string): id is SandboxProviderId {
  return (SANDBOX_PROVIDER_IDS as string[]).includes(id);
}

/** Validate the credential shape for a provider. Returns an error message or null. */
export function validateSandboxCredentials(id: SandboxProviderId, c: Record<string, string>): string | null {
  switch (id) {
    case "vercel_sandbox":
      return c.token && c.team_id && c.project_id ? null : "Access token, team ID and project ID are required.";
    case "e2b":
      return c.api_key ? null : "E2B API key is required.";
    case "daytona":
      return c.api_key ? null : "Daytona API key is required.";
    case "docker_sandboxes":
      if (!c.username || !c.token) return "Docker ID and personal access token are required.";
      if (c.org && !UUID_RE.test(c.org)) return "Organization must be the organization's UUID.";
      if (c.size && !["micro", "small", "medium", "large", "xl"].includes(c.size)) return "Size must be micro, small, medium, large or xl.";
      return null;
    case "locci":
      if (!c.api_key) return "Locci API key is required.";
      return c.url ? checkUrl(c.url, "Locci URL") : null;
    case "locci_self_hosted":
      if (!c.url || !c.api_key) return "Locci URL and API key are required.";
      return checkUrl(c.url, "Locci URL");
    case "dock":
      if (isCloudEdition()) return "Dock is experimental and only available in self-hosted Community installs.";
      if (!c.url || !c.api_key || !c.workspace_id) return "Dock URL, API key and workspace ID are required.";
      if (!UUID_RE.test(c.workspace_id)) return "Dock workspace ID must be a UUID.";
      return checkUrl(c.url, "Dock URL");
    case "chainrivals_compute":
      return c.org_id ? null : "Pair a machine in ChainRivals → Compute; it is not added as a connector.";
    case "railway_runner":
    case "chainrivals_runner": {
      if (!c.url || !c.token) return "Runner URL and token are required.";
      try {
        const u = new URL(c.url);
        if (u.protocol !== "https:" && !/^(localhost|127\.|10\.|192\.168\.|runner$)/.test(u.hostname) && process.env.NODE_ENV === "production") {
          return "Runner URL must use https.";
        }
      } catch {
        return "Runner URL is not a valid URL.";
      }
      return c.token.length >= 24 ? null : "Runner token must be at least 24 characters.";
    }
  }
}

export function createSandboxProvider(id: SandboxProviderId, c: Record<string, string>): SandboxProvider {
  switch (id) {
    case "vercel_sandbox":
      return vercelSandboxProvider({ token: c.token, teamId: c.team_id, projectId: c.project_id });
    case "e2b":
      return e2bProvider({ apiKey: c.api_key, template: c.template || undefined });
    case "daytona":
      return daytonaProvider({ apiKey: c.api_key, apiUrl: c.api_url || undefined, target: c.target || undefined, image: c.image || undefined });
    case "docker_sandboxes":
      return dockerSandboxesProvider(dockerSandboxesCreds(c));
    case "locci":
    case "locci_self_hosted":
      return locciProvider(locciCreds(c), id, SANDBOX_PROVIDER_NAMES[id]);
    case "railway_runner":
      return runnerProvider({ url: c.url, token: c.token }, "railway_runner", SANDBOX_PROVIDER_NAMES.railway_runner);
    case "chainrivals_runner":
      return runnerProvider({ url: c.url, token: c.token }, "chainrivals_runner", SANDBOX_PROVIDER_NAMES.chainrivals_runner);
    case "dock":
      return dockProvider(dockCreds(c));
    case "chainrivals_compute":
      return computeSandboxProvider({ orgId: c.org_id, agentId: c.agent_id || undefined, target: c.target === "hosted" ? "hosted" : "org", module: c.module || undefined });
  }
}

export async function sandboxHealth(id: SandboxProviderId, c: Record<string, string>): Promise<{ ok: boolean; message: string }> {
  switch (id) {
    case "vercel_sandbox":
      return vercelSandboxHealth({ token: c.token, teamId: c.team_id, projectId: c.project_id });
    case "e2b":
      return e2bHealth({ apiKey: c.api_key });
    case "daytona":
      return daytonaHealth({ apiKey: c.api_key, apiUrl: c.api_url || undefined, target: c.target || undefined });
    case "docker_sandboxes":
      return dockerSandboxesHealth(dockerSandboxesCreds(c));
    case "locci":
    case "locci_self_hosted":
      return locciHealth(locciCreds(c));
    case "railway_runner":
    case "chainrivals_runner":
      return runnerHealth({ url: c.url, token: c.token });
    case "dock":
      return dockHealth(dockCreds(c));
    case "chainrivals_compute":
      return { ok: true, message: "Paired machines report their own health in ChainRivals → Compute." };
  }
}

/** Every provider configured through env (self-hosters who don't use the Connectors UI), preferred first. */
export function sandboxCandidatesFromEnv(): Array<{ id: SandboxProviderId; credentials: Record<string, string> }> {
  const e = process.env;
  const preferred = (e.SANDBOX_PROVIDER || "").trim() as SandboxProviderId | "";
  const candidates: Array<{ id: SandboxProviderId; credentials: Record<string, string> } | null> = [
    e.CHAINRIVALS_RUNNER_URL && e.CHAINRIVALS_RUNNER_TOKEN
      ? { id: "chainrivals_runner", credentials: { url: e.CHAINRIVALS_RUNNER_URL, token: e.CHAINRIVALS_RUNNER_TOKEN } }
      : null,
    e.VERCEL_SANDBOX_TOKEN && e.VERCEL_SANDBOX_TEAM_ID && e.VERCEL_SANDBOX_PROJECT_ID
      ? { id: "vercel_sandbox", credentials: { token: e.VERCEL_SANDBOX_TOKEN, team_id: e.VERCEL_SANDBOX_TEAM_ID, project_id: e.VERCEL_SANDBOX_PROJECT_ID } }
      : null,
    e.E2B_API_KEY ? { id: "e2b", credentials: { api_key: e.E2B_API_KEY, template: e.E2B_TEMPLATE || "" } } : null,
    e.DOCKER_SANDBOXES_USERNAME && e.DOCKER_SANDBOXES_TOKEN
      ? {
          id: "docker_sandboxes",
          credentials: {
            username: e.DOCKER_SANDBOXES_USERNAME,
            token: e.DOCKER_SANDBOXES_TOKEN,
            org: e.DOCKER_SANDBOXES_ORG || "",
            image: e.DOCKER_SANDBOXES_IMAGE || "",
            size: e.DOCKER_SANDBOXES_SIZE || "",
          },
        }
      : null,
    e.DAYTONA_API_KEY ? { id: "daytona", credentials: { api_key: e.DAYTONA_API_KEY, api_url: e.DAYTONA_API_URL || "", target: e.DAYTONA_TARGET || "" } } : null,
    e.LOCCI_API_KEY
      ? { id: "locci", credentials: { api_key: e.LOCCI_API_KEY, url: e.LOCCI_API_URL || "", pool: e.LOCCI_POOL || "" } }
      : null,
    e.LOCCI_SELF_HOSTED_URL && e.LOCCI_SELF_HOSTED_API_KEY
      ? { id: "locci_self_hosted", credentials: { api_key: e.LOCCI_SELF_HOSTED_API_KEY, url: e.LOCCI_SELF_HOSTED_URL, pool: e.LOCCI_POOL || "" } }
      : null,
    // Experimental: self-hosted Community installs only, never Cloud.
    !isCloudEdition() && e.DOCK_API_URL && e.DOCK_API_KEY && e.DOCK_WORKSPACE_ID
      ? {
          id: "dock",
          credentials: {
            url: e.DOCK_API_URL,
            api_key: e.DOCK_API_KEY,
            workspace_id: e.DOCK_WORKSPACE_ID,
            image: e.DOCK_IMAGE || "",
            environment: e.DOCK_ENVIRONMENT || "",
          },
        }
      : null,
  ];
  const available = candidates.filter(Boolean) as Array<{ id: SandboxProviderId; credentials: Record<string, string> }>;
  const first = available.find((c) => c.id === preferred);
  return first ? [first, ...available.filter((c) => c !== first)] : available;
}

/** The preferred env-configured provider. */
export function sandboxFromEnv(): { id: SandboxProviderId; credentials: Record<string, string> } | null {
  return sandboxCandidatesFromEnv()[0] || null;
}
