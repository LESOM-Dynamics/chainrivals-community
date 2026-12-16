import { createHash } from "node:crypto";
import type { ConnectorAdapter, ConnectorCredentials } from "../types";

/**
 * Vanta — compliance automation (SOC 2, ISO 27001 and others).
 *
 * ChainRivals pushes its security records into the workspace's own Vanta tenant through a
 * private integration (Vanta's Build Integrations API, client-credentials OAuth):
 *   - monitored smart contracts → a Custom Resource, so Custom Tests can check, for example,
 *     that every production contract is monitored and has no open critical alerts;
 *   - Investigator cases and their tasks (ChainRivals Cloud) → Security Tasks, so Vanta tracks
 *     incident follow-ups against their SLAs.
 *
 * Vanta API used (https://developer.vanta.com/reference/build-integrations/overview):
 *   POST {api}/oauth/token                  JSON { client_id, client_secret, scope, grant_type: client_credentials }
 *   PUT  {api}/v1/resources/custom_resource { resourceId, resources: [{ displayName, uniqueId, externalUrl, customProperties }] }
 *   PUT  {api}/v1/resources/security_task   { resourceId, resources: [{ ...task fields }] }
 *   GET  {api}/v1/resources/<type>?resourceId=…   (health check)
 * Each PUT is a full-state sync: anything left out is deleted in Vanta. At most 10,000 resources and
 * 10 MB per PUT; 10 requests a minute per token; a new token revokes the app's previous one.
 */

export const VANTA_HOSTS = ["api.vanta.com", "api.vanta-gov.com"] as const;
export const VANTA_SCOPES = "connectors.self:write-resource connectors.self:read-resource";
export const VANTA_MAX_RESOURCES = 10_000;
/** Vanta takes at most 10 MB per sync; keep a margin for the envelope. */
export const VANTA_MAX_BYTES = 9_500_000;

export type VantaResourcePath = "custom_resource" | "security_task";

export function vantaBase(credentials: ConnectorCredentials): string {
  const raw = (credentials.api_base || "https://api.vanta.com").trim().replace(/\/+$/, "");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Vanta API URL is not a valid URL.");
  }
  if (url.protocol !== "https:" || !(VANTA_HOSTS as readonly string[]).includes(url.hostname) || (url.pathname && url.pathname !== "/")) {
    throw new Error("Vanta API URL must be https://api.vanta.com or, for Vanta Gov, https://api.vanta-gov.com.");
  }
  return `https://${url.hostname}`;
}

let sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** Tests only: skip the back-off waits. */
export function __setVantaSleep(fn: (ms: number) => Promise<void>) {
  sleep = fn;
}

// One live token per Vanta app (a new one revokes the last), so tokens are cached per process —
// on globalThis, because Next.js bundles each route with its own copy of this module.
const g = globalThis as typeof globalThis & { __chainrivalsVantaTokens?: Map<string, { token: string; expiresAt: number }> };
const tokenCache = (g.__chainrivalsVantaTokens ??= new Map());
export function __clearVantaTokens() {
  tokenCache.clear();
}

// Keyed on the secret too (hashed): a token is only reused by callers who hold the same secret,
// never by someone who merely knows the client id.
const cacheKey = (credentials: ConnectorCredentials) =>
  `${vantaBase(credentials)}|${(credentials.client_id || "").trim()}|${createHash("sha256").update((credentials.client_secret || "").trim()).digest("hex")}`;

export async function vantaToken(credentials: ConnectorCredentials, opts: { fresh?: boolean } = {}): Promise<string> {
  const key = cacheKey(credentials);
  const cached = tokenCache.get(key);
  if (!opts.fresh && cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  const response = await fetch(`${vantaBase(credentials)}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      client_id: (credentials.client_id || "").trim(),
      client_secret: (credentials.client_secret || "").trim(),
      scope: VANTA_SCOPES,
      grant_type: "client_credentials",
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const json: any = await response.json().catch(() => null);
  if (!response.ok || !json?.access_token) {
    const reason = json?.error_description || json?.error || `HTTP ${response.status}`;
    if (response.status === 400 || response.status === 401) {
      throw new Error(`Vanta refused the client ID or secret (${String(reason).slice(0, 160)}). Check the private Build Integrations app in Vanta's Developer Console.`);
    }
    throw new Error(`Vanta token request failed: ${String(reason).slice(0, 200)}`);
  }
  const ttl = Number(json.expires_in) > 0 ? Number(json.expires_in) * 1000 : 3_600_000;
  tokenCache.set(key, { token: String(json.access_token), expiresAt: Date.now() + ttl });
  return String(json.access_token);
}

/** Request with a Bearer token: retries once on 401 with a fresh token, and backs off on 429 (no Retry-After is sent). */
async function vantaRequest(credentials: ConnectorCredentials, method: "GET" | "PUT", path: string, body?: unknown) {
  let token = await vantaToken(credentials);
  let refreshed = false;
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(`${vantaBase(credentials)}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60_000),
    });
    if (response.status === 401 && !refreshed) {
      refreshed = true;
      token = await vantaToken(credentials, { fresh: true });
      continue;
    }
    if ((response.status === 429 || response.status >= 500) && attempt < 3) {
      await sleep(5_000 * 2 ** attempt);
      continue;
    }
    const text = await response.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { response, json };
  }
}

function vantaError(prefix: string, response: Response, json: any): Error {
  const detail = json?.message || json?.error?.message || json?.error || json?.errors?.[0]?.message;
  if (response.status === 403) return new Error(`${prefix}: Vanta denied access (HTTP 403). Check the app's scopes (${VANTA_SCOPES}).`);
  if (response.status === 404) return new Error(`${prefix}: Vanta does not know that resource ID (HTTP 404). Copy it again from the app's Resources tab.`);
  return new Error(`${prefix}: HTTP ${response.status}${detail ? ` — ${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 240)}` : ""}`);
}

/** Full-state sync of one resource type. Never call it with a list you failed to build completely. */
export async function vantaSync(
  credentials: ConnectorCredentials,
  path: VantaResourcePath,
  resourceId: string,
  resources: unknown[],
): Promise<{ success: boolean; raw: unknown }> {
  if (!resourceId.trim()) throw new Error("Missing Vanta resource ID.");
  if (resources.length > VANTA_MAX_RESOURCES) throw new Error(`Vanta accepts at most ${VANTA_MAX_RESOURCES} resources per sync.`);
  const body = { resourceId: resourceId.trim(), resources };
  const bytes = Buffer.byteLength(JSON.stringify(body));
  if (bytes > VANTA_MAX_BYTES) throw new Error(`This sync is ${(bytes / 1e6).toFixed(1)} MB, over Vanta's 10 MB limit; nothing was sent.`);
  const { response, json } = await vantaRequest(credentials, "PUT", `/v1/resources/${path}`, body);
  if (!response.ok) throw vantaError(`Vanta ${path} sync failed`, response, json);
  return { success: json?.success !== false, raw: json };
}

export async function vantaList(credentials: ConnectorCredentials, path: VantaResourcePath, resourceId: string): Promise<unknown[]> {
  const { response, json } = await vantaRequest(credentials, "GET", `/v1/resources/${path}?resourceId=${encodeURIComponent(resourceId.trim())}`);
  if (!response.ok) throw vantaError(`Vanta ${path} read failed`, response, json);
  return Array.isArray(json?.resources) ? json.resources : Array.isArray(json?.results?.data) ? json.results.data : [];
}

export function configuredVantaResources(credentials: ConnectorCredentials): Array<{ path: VantaResourcePath; resourceId: string; label: string }> {
  const out: Array<{ path: VantaResourcePath; resourceId: string; label: string }> = [];
  if (credentials.contracts_resource_id?.trim()) out.push({ path: "custom_resource", resourceId: credentials.contracts_resource_id.trim(), label: "monitored contracts" });
  if (credentials.tasks_resource_id?.trim()) out.push({ path: "security_task", resourceId: credentials.tasks_resource_id.trim(), label: "security tasks" });
  return out;
}

export const vantaAdapter: ConnectorAdapter = {
  manifest: {
    id: "vanta",
    name: "Vanta",
    tagline: "Web3 security evidence for SOC 2 and ISO 27001",
    description:
      "Send ChainRivals security records to your own Vanta tenant as compliance evidence. Monitored smart contracts become a Vanta custom resource, so Custom Tests can check that every production contract is monitored and has no open critical alerts. With ChainRivals Cloud, Investigator cases and their tasks become Vanta Security Tasks, so incident follow-ups are tracked against your SLAs. Syncs hourly through a private Vanta integration that you create in your own Vanta account; nothing is read from Vanta beyond what ChainRivals pushed. Built by ChainRivals; not affiliated with or endorsed by Vanta.",
    category: "compliance",
    icon: "ShieldCheck",
    publisher: "ChainRivals",
    authKind: "api_key",
    scope: "org",
    capabilities: [
      { id: "compliance.sync", label: "Sync compliance evidence", description: "Monitored contracts (WatchTower) and incident cases (Investigator) pushed to Vanta every hour" },
    ],
    compatibleModules: ["watchtower", "investigator"],
    docsUrl: "https://developer.vanta.com/docs/quickstart/build-private-integration",
    setupHints: [
      "In Vanta: Settings → Developer Console → Create → Build Integrations, Private. Copy the client ID and secret.",
      "In that app's Resources tab add a Custom Resource \"ChainRivals monitored contract\" (fields in docs/VANTA.md) and a Security Task resource. Copy each Resource ID.",
      "Use a Vanta app made only for this ChainRivals workspace. Grant the connector to WatchTower (contracts) and, on ChainRivals Cloud, to Investigator (cases). Each sync replaces what ChainRivals sent before.",
    ],
    credentialFields: [
      { key: "client_id", label: "Client ID", type: "text", required: true, placeholder: "vci_…" },
      { key: "client_secret", label: "Client secret", type: "password", required: true, placeholder: "vcs_…" },
      { key: "contracts_resource_id", label: "Resource ID: monitored contracts (Custom Resource)", type: "text", placeholder: "from the app's Resources tab" },
      { key: "tasks_resource_id", label: "Resource ID: security tasks (Cloud)", type: "text", placeholder: "from the app's Resources tab" },
      { key: "api_base", label: "Vanta API URL (optional)", type: "url", placeholder: "https://api.vanta.com — or https://api.vanta-gov.com" },
      { key: "link_base_url", label: "ChainRivals https address for links (optional)", type: "url", placeholder: "defaults to APP_URL" },
    ],
  },
  validateConfig(_config, credentials) {
    if (!credentials.client_id?.trim()) return "Client ID is required.";
    if (!credentials.client_secret?.trim()) return "Client secret is required.";
    if (!configuredVantaResources(credentials).length) return "Add at least one Vanta resource ID (monitored contracts or security tasks).";
    try {
      vantaBase(credentials);
    } catch (e: any) {
      return e.message;
    }
    if (credentials.link_base_url?.trim() && !/^https:\/\//i.test(credentials.link_base_url.trim())) return "Links in Vanta must use https.";
    return null;
  },
  async healthCheck(credentials) {
    try {
      await vantaToken(credentials);
    } catch (e: any) {
      return { ok: false, health: "error", message: e?.message || "Vanta is not reachable." };
    }
    const problems: string[] = [];
    const ok: string[] = [];
    for (const r of configuredVantaResources(credentials)) {
      try {
        const items = await vantaList(credentials, r.path, r.resourceId);
        ok.push(`${r.label} (${items.length} in Vanta)`);
      } catch (e: any) {
        problems.push(e?.message || `${r.label}: check failed`);
      }
    }
    if (problems.length && !ok.length) return { ok: false, health: "error", message: problems.join(" ") };
    if (problems.length) return { ok: true, health: "degraded", message: `Connected. Ready: ${ok.join(", ")}. ${problems.join(" ")}` };
    return { ok: true, health: "healthy", message: `Connected to Vanta. Ready to sync ${ok.join(" and ")}.` };
  },
};
