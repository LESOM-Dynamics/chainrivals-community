import { allowedByokHost } from "@/lib/server/threatIntel";
import type { CanonicalEvent, ConnectorAdapter, ConnectorCredentials, HealthResult } from "../types";

function severity(value: unknown): CanonicalEvent["severity"] {
  const normalized = String(value || "info").toLowerCase();
  if (["critical", "high", "medium", "low", "info"].includes(normalized)) return normalized as CanonicalEvent["severity"];
  return "info";
}

function valuesAtPath(input: any, path?: string): any[] {
  const value = path ? path.split(".").reduce((current, key) => current?.[key], input) : input?.alerts || input?.data || input;
  return Array.isArray(value) ? value : [];
}

export const genericHttpsAdapter: ConnectorAdapter = {
  manifest: {
    id: "generic_https_feed",
    name: "HTTPS Threat Feed",
    tagline: "Pull a licensed JSON threat-intel endpoint",
    description:
      "Connect any allowlisted HTTPS JSON feed that returns an alerts array. Environment THREAT_INTEL_FEED_URL / THREAT_INTEL_SOURCES_JSON remain supported as fallbacks.",
    category: "security_intelligence",
    icon: "Radio",
    publisher: "ChainRivals",
    authKind: "api_key",
    scope: "org",
    featured: true,
    capabilities: [{ id: "threat.intel.pull", label: "Pull threat alerts" }],
    compatibleModules: ["threat_monitor", "exploit_intel", "agents"],
    credentialFields: [
      { key: "url", label: "HTTPS feed URL", type: "url", required: true, placeholder: "https://api.provider.com/alerts" },
      { key: "token", label: "API token (optional)", type: "password" },
      { key: "auth", label: "Auth header (bearer | x-api-key | none)", type: "text", placeholder: "bearer" },
      { key: "path", label: "JSON array path", type: "text", placeholder: "data.alerts" },
      { key: "name", label: "Display name", type: "text", placeholder: "Cyvers" },
    ],
  },
  validateConfig(_config, credentials) {
    try {
      const parsed = new URL(credentials.url || "");
      if (parsed.protocol !== "https:") return "Feed URL must use HTTPS.";
      if (!allowedByokHost(parsed.hostname.toLowerCase())) {
        return "Host is not on the trusted provider allow-list. Ask the operator to add it to THREAT_INTEL_BYOK_ALLOWED_HOSTS.";
      }
    } catch {
      return "A valid HTTPS URL is required.";
    }
    return null;
  },
  async healthCheck(credentials): Promise<HealthResult> {
    try {
      const events = await pullFeed(credentials);
      return { ok: true, health: "healthy", message: `Fetched ${events.length} alerts.` };
    } catch (error: any) {
      return { ok: false, health: "error", message: error?.message || "Feed health check failed." };
    }
  },
  async pull(credentials) {
    return pullFeed(credentials);
  },
};

export const byokSessionAdapter: ConnectorAdapter = {
  manifest: {
    id: "byok_session",
    name: "BYOK Session Feed",
    tagline: "Ephemeral per-browser threat feed credentials",
    description:
      "Session-only Bring Your Own Key connections from Threat Monitor. Keys are never stored in the Marketplace vault—use HTTPS Threat Feed for durable org installs.",
    category: "security_intelligence",
    icon: "Key",
    publisher: "ChainRivals",
    authKind: "session_byok",
    scope: "user",
    capabilities: [{ id: "threat.intel.pull", label: "Pull threat alerts (session)" }],
    compatibleModules: ["threat_monitor"],
    setupHints: ["Open Threat Monitor and use Connect BYOK for a temporary feed."],
  },
  async healthCheck(): Promise<HealthResult> {
    return { ok: true, health: "healthy", message: "Session BYOK is configured in Threat Monitor, not as a durable installation." };
  },
};

async function pullFeed(credentials: ConnectorCredentials): Promise<CanonicalEvent[]> {
  const auth = credentials.auth === "x-api-key" || credentials.auth === "none" ? credentials.auth : "bearer";
  const headers: Record<string, string> = {};
  if (credentials.token && auth !== "none") {
    headers[auth === "x-api-key" ? "x-api-key" : "Authorization"] =
      auth === "x-api-key" ? credentials.token : `Bearer ${credentials.token}`;
  }
  const response = await fetch(credentials.url, { headers, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  const source = credentials.name || "HTTPS feed";
  const now = new Date().toISOString();
  return valuesAtPath(data, credentials.path || undefined).map((item: any, index: number): CanonicalEvent => {
    const id = String(item.id || item.hash || item.alertId || item.tx || `${source}-${index}`);
    return {
      id,
      idempotencyKey: `${source}:${id}`,
      source,
      sourceEventId: id,
      severity: severity(item.severity || item.sev),
      type: item.type || item.findingType || item.name || "Security signal",
      title: item.type || item.name || "Security signal",
      message: item.message || item.description || "No description supplied.",
      entities: {
        chain: String(item.chain || item.chainId || "Unknown"),
        address: item.address || item.addresses?.[0] || item.contracts?.[0]?.address || "",
        tx: item.transaction || item.transactionHash || item.tx || item.source?.transactionHash || "",
      },
      occurredAt: item.timestamp || item.createdAt || item.ts || now,
      ingestedAt: now,
      raw: item,
    };
  });
}
