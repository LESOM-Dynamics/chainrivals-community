import { createHash } from "node:crypto";
import { hostname } from "node:os";
import pkg from "../../../../package.json";
import { cloudBaseUrl, getEdition } from "@/lib/edition";
import { isForkSimConfigured } from "@/lib/server/simulation/config";

/**
 * Anonymous install heartbeat for self-hosted (Community) installs.
 *
 * What is sent (and nothing else) — see docs/TELEMETRY.md:
 *   an anonymous install ID (a one-way hash, not reversible to your URL or keys),
 *   the ChainRivals version and edition, how it is deployed (docker / vercel / node),
 *   the Node.js major version, and yes/no flags for which features are configured.
 * Never sent: URLs, IP-derived data we store, user counts, emails, addresses, contract
 * data, scan results, API keys or any other credential.
 *
 * Off when: CHAINRIVALS_TELEMETRY=off (or 0/false/disabled), DO_NOT_TRACK=1,
 * NODE_ENV is not production, or this is ChainRivals Cloud itself.
 */

export const TELEMETRY_SCHEMA = 1;
const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_GAP_MS = 23 * 60 * 60 * 1000;

export type HeartbeatTrigger = "startup" | "interval" | "cron";

export interface HeartbeatPayload {
  schema: number;
  installId: string;
  version: string;
  edition: "community" | "cloud";
  deploy: "docker" | "vercel" | "node";
  nodeMajor: number;
  trigger: HeartbeatTrigger;
  features: {
    supabase: boolean;
    stripe: boolean;
    aiProviders: number;
    threatFeeds: boolean;
    forkSimulation: boolean;
    sandboxProviders: string[];
    connectorsVault: boolean;
    cloudEscalation: boolean;
  };
}

function off(value: string | undefined): boolean {
  return ["0", "false", "off", "no", "disabled"].includes((value || "").trim().toLowerCase());
}

export function telemetryDisabledReason(env: NodeJS.ProcessEnv = process.env): string | null {
  if (getEdition() === "cloud") return "cloud_edition";
  if (off(env.CHAINRIVALS_TELEMETRY)) return "opted_out";
  if ((env.DO_NOT_TRACK || "").trim() === "1") return "do_not_track";
  if (env.NODE_ENV !== "production") return "not_production";
  return null;
}

export function telemetryEndpoint(env: NodeJS.ProcessEnv = process.env): string {
  return (env.CHAINRIVALS_TELEMETRY_URL || `${cloudBaseUrl()}/api/telemetry/heartbeat`).trim();
}

/** Stable, anonymous, one-way install ID. Includes a secret so it cannot be guessed from a public URL. */
export function installId(env: NodeJS.ProcessEnv = process.env): string {
  const parts = [env.APP_URL || env.NEXT_PUBLIC_APP_URL || "", env.NEXT_PUBLIC_SUPABASE_URL || "", env.CONNECTORS_ENCRYPTION_KEY || ""];
  if (parts.every((p) => !p)) parts.push(hostname());
  return createHash("sha256").update(`chainrivals-install-v1|${parts.join("|")}`).digest("hex").slice(0, 32);
}

function sandboxProviders(env: NodeJS.ProcessEnv): string[] {
  const out: string[] = [];
  if (env.CHAINRIVALS_RUNNER_URL) out.push("runner");
  if (env.VERCEL_SANDBOX_TOKEN || env.VERCEL_OIDC_TOKEN) out.push("vercel");
  if (env.E2B_API_KEY) out.push("e2b");
  if (env.DAYTONA_API_KEY) out.push("daytona");
  if (env.DOCKER_SANDBOXES_TOKEN) out.push("docker");
  if (env.LOCCI_API_KEY || env.LOCCI_SELF_HOSTED_URL) out.push("locci");
  return out;
}

export function buildHeartbeat(trigger: HeartbeatTrigger, env: NodeJS.ProcessEnv = process.env): HeartbeatPayload {
  const aiProviders = [env.OPENAI_API_KEY, env.ANTHROPIC_API_KEY, env.GEMINI_API_KEY, env.OPENROUTER_API_KEY].filter(Boolean).length;
  return {
    schema: TELEMETRY_SCHEMA,
    installId: installId(env),
    version: String((pkg as { version?: string }).version || "unknown"),
    edition: getEdition(),
    deploy: env.CHAINRIVALS_DEPLOY === "docker" ? "docker" : env.VERCEL ? "vercel" : "node",
    nodeMajor: Number(process.versions.node.split(".")[0]) || 0,
    trigger,
    features: {
      supabase: Boolean(env.NEXT_PUBLIC_SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY),
      stripe: Boolean(env.STRIPE_SECRET_KEY),
      aiProviders,
      threatFeeds: Boolean(env.THREAT_INTEL_FEED_URL || env.THREAT_INTEL_SOURCES_JSON || env.FORTA_API_KEY),
      forkSimulation: isForkSimConfigured(),
      sandboxProviders: sandboxProviders(env),
      connectorsVault: Boolean(env.CONNECTORS_ENCRYPTION_KEY),
      cloudEscalation: Boolean(env.NEXT_PUBLIC_CHAINRIVALS_CLOUD_URL),
    },
  };
}

let lastSentAt = 0;
let loopStarted = false;

export type HeartbeatResult = "sent" | "skipped" | "disabled" | "failed";

/** Sends at most one heartbeat per ~day per process. Never throws, never blocks longer than 5 s. */
export async function maybeSendHeartbeat(trigger: HeartbeatTrigger, fetchImpl: typeof fetch = fetch): Promise<HeartbeatResult> {
  if (telemetryDisabledReason()) return "disabled";
  if (Date.now() - lastSentAt < MIN_GAP_MS) return "skipped";
  const endpoint = telemetryEndpoint();
  try {
    const self = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL;
    if (self && new URL(endpoint).host === new URL(self).host) return "disabled"; // never report to ourselves
  } catch {
    return "disabled";
  }
  lastSentAt = Date.now();
  try {
    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": `chainrivals-community/${(pkg as { version?: string }).version}` },
      body: JSON.stringify(buildHeartbeat(trigger)),
      signal: AbortSignal.timeout(5000),
    });
    return res.ok ? "sent" : "failed";
  } catch {
    return "failed";
  }
}

/** Long-running servers (Docker / node): one heartbeat shortly after start, then daily. */
export function startHeartbeatLoop(): void {
  if (loopStarted) return;
  loopStarted = true;
  const reason = telemetryDisabledReason();
  if (reason) return;
  console.info(
    `[chainrivals] Anonymous install heartbeat is on (version, edition and which features are configured; no URLs, users or data). ` +
      `Set CHAINRIVALS_TELEMETRY=off to disable. Details: docs/TELEMETRY.md`,
  );
  const first = setTimeout(() => void maybeSendHeartbeat("startup"), 60_000);
  const daily = setInterval(() => void maybeSendHeartbeat("interval"), DAY_MS);
  first.unref?.();
  daily.unref?.();
}

export function resetHeartbeatState(): void {
  lastSentAt = 0;
  loopStarted = false;
}
