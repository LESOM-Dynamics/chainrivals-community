import type { CanonicalEvent, ConnectorAdapter, ConnectorCredentials, HealthResult } from "../types";

function severity(value: unknown): CanonicalEvent["severity"] {
  const normalized = String(value || "info").toLowerCase();
  if (["critical", "high", "medium", "low", "info"].includes(normalized)) return normalized as CanonicalEvent["severity"];
  return "info";
}

export const fortaAdapter: ConnectorAdapter = {
  manifest: {
    id: "forta",
    name: "Forta",
    tagline: "On-chain detection bot alerts via Forta GraphQL",
    description:
      "Pull recent Forta bot alerts into Threat Monitor. Bot IDs are required. Environment variables FORTA_API_KEY and FORTA_BOT_IDS remain supported as a fallback.",
    category: "security_intelligence",
    icon: "Shield",
    publisher: "ChainRivals",
    authKind: "api_key",
    scope: "org",
    featured: true,
    capabilities: [
      { id: "threat.intel.pull", label: "Pull threat alerts", description: "Fetch Forta detection alerts" },
    ],
    compatibleModules: ["threat_monitor", "exploit_intel", "agents"],
    docsUrl: "https://docs.forta.network",
    credentialFields: [
      { key: "api_key", label: "Forta API key", type: "password", required: true },
      { key: "bot_ids", label: "Bot IDs (comma-separated)", type: "text", required: true, placeholder: "0xabc…,0xdef…" },
    ],
  },
  validateConfig(_config, credentials) {
    if (!credentials.api_key) return "API key is required.";
    if (!credentials.bot_ids?.trim()) return "At least one bot ID is required.";
    return null;
  },
  async healthCheck(credentials: ConnectorCredentials): Promise<HealthResult> {
    try {
      const alerts = await pullForta(credentials);
      return { ok: true, health: "healthy", message: `Fetched ${alerts.length} recent alerts.` };
    } catch (error: any) {
      return { ok: false, health: "error", message: error?.message || "Forta health check failed." };
    }
  },
  async pull(credentials) {
    return pullForta(credentials);
  },
};

async function pullForta(credentials: ConnectorCredentials): Promise<CanonicalEvent[]> {
  const bots = (credentials.bot_ids || "").split(",").map((id) => id.trim()).filter(Boolean);
  if (!credentials.api_key || bots.length === 0) return [];
  const query = `query Alerts($input: AlertsInput) { alerts(input: $input) { alerts { hash alertId name description severity findingType protocol chainId createdAt addresses source { transactionHash } } } }`;
  const response = await fetch("https://api.forta.network/graphql", {
    method: "POST",
    headers: { Authorization: `Bearer ${credentials.api_key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables: { input: { bots, first: 100, createdSince: 1_800_000 } } }),
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  if (data.errors?.length) throw new Error(data.errors[0].message || "GraphQL error");
  const items = data?.data?.alerts?.alerts || [];
  const now = new Date().toISOString();
  return items.map((item: any, index: number): CanonicalEvent => {
    const id = String(item.hash || item.alertId || `forta-${index}`);
    return {
      id,
      idempotencyKey: `forta:${id}`,
      source: "Forta",
      sourceEventId: id,
      severity: severity(item.severity),
      type: item.findingType || item.name || "Security signal",
      title: item.name || item.findingType || "Forta alert",
      message: item.description || "No description supplied.",
      entities: {
        chain: String(item.chainId || "Unknown"),
        address: item.addresses?.[0] || "",
        tx: item.source?.transactionHash || "",
      },
      occurredAt: item.createdAt || now,
      ingestedAt: now,
      raw: item,
    };
  });
}
