export type ThreatSourceConfig = { id: string; name?: string; url: string; token?: string; auth?: "bearer" | "x-api-key" | "none"; path?: string };
export type ThreatAlert = { id: string; sev: string; type: string; proto: string; chain: string; src: string; addr: string; msg: string; ts: string; tx: string; read: false; usdAtRisk: string | null };
export type SourceHealth = { id: string; name: string; status: "live" | "unconfigured" | "error"; count: number; error?: string };
export interface ThreatIntelResult { configured: boolean; alerts: ThreatAlert[]; sources: SourceHealth[] }

const SEVERITY_VALUES = ["critical", "high", "medium", "low", "info"] as const;

function severity(value: unknown): string {
  const normalized = String(value || "info").toLowerCase();
  return (SEVERITY_VALUES as readonly string[]).includes(normalized) ? normalized : "info";
}

function valuesAtPath(input: any, path?: string): any[] {
  const value = path ? path.split(".").reduce((current, key) => current?.[key], input) : input?.alerts || input?.data || input;
  return Array.isArray(value) ? value : [];
}

function normalize(item: any, source: string, index: number): ThreatAlert {
  return {
    id: String(item.id || item.hash || item.alertId || item.tx || item.transaction || `${source}-${item.timestamp || item.createdAt || Date.now()}-${index}`),
    sev: severity(item.severity || item.sev),
    type: item.type || item.findingType || item.name || "Security signal",
    proto: item.protocol || item.project || item.projectName || "Unknown protocol",
    chain: String(item.chain || item.chainId || "Unknown"),
    src: item.source || source,
    addr: item.address || item.addresses?.[0] || item.contracts?.[0]?.address || "",
    msg: item.message || item.description || "No description supplied.",
    ts: item.timestamp || item.createdAt || item.ts || new Date().toISOString(),
    tx: item.transaction || item.transactionHash || item.tx || item.source?.transactionHash || "",
    read: false,
    usdAtRisk: item.usdAtRisk == null && item.loss == null ? null : String(item.usdAtRisk ?? item.loss),
  };
}

async function genericSource(config: ThreatSourceConfig): Promise<ThreatAlert[]> {
  const headers: Record<string, string> = {};
  if (config.token && config.auth !== "none") {
    headers[config.auth === "x-api-key" ? "x-api-key" : "Authorization"] = config.auth === "x-api-key" ? config.token : `Bearer ${config.token}`;
  }
  const response = await fetch(config.url, { headers, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  return valuesAtPath(data, config.path).map((item, index) => normalize(item, config.name || config.id, index));
}

// BYOK is intentionally constrained to known provider domains + operator allow-list.
const BUILT_IN_BYOK_HOSTS = [
  "api.forta.network", "api.gopluslabs.io", "api.cyvers.ai", "api.hypernative.io",
  "api.chainalysis.com", "api.trmlabs.com", "api.elliptic.co", "api.blocksec.com",
  "api.slowmist.com", "api.certik.com", "api.peckshield.com",
];

export function allowedByokHost(hostname: string): boolean {
  const configured = (process.env.THREAT_INTEL_BYOK_ALLOWED_HOSTS || "")
    .split(",").map((host) => host.trim().toLowerCase()).filter(Boolean);
  return [...BUILT_IN_BYOK_HOSTS, ...configured].some((host) => hostname === host || hostname.endsWith(`.${host}`));
}

export function byokSource(input: unknown, index: number): ThreatSourceConfig | null {
  if (!input || typeof input !== "object") return null;
  const value = input as Record<string, unknown>;
  const url = typeof value.url === "string" ? value.url.trim() : "";
  const name = typeof value.name === "string" ? value.name.trim().slice(0, 80) : "Custom feed";
  const token = typeof value.token === "string" ? value.token.trim().slice(0, 4096) : "";
  const auth = value.auth === "x-api-key" || value.auth === "none" ? value.auth : "bearer";
  const path = typeof value.path === "string" ? value.path.trim().slice(0, 160) : undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || !allowedByokHost(parsed.hostname.toLowerCase())) return null;
    return { id: `byok-${index}-${parsed.hostname}`, name, url: parsed.toString(), token: token || undefined, auth, path };
  } catch {
    return null;
  }
}

async function fortaSource(): Promise<ThreatAlert[] | null> {
  const key = process.env.FORTA_API_KEY;
  const bots = (process.env.FORTA_BOT_IDS || "").split(",").map((id) => id.trim()).filter(Boolean);
  if (!key || bots.length === 0) return null;
  const query = `query Alerts($input: AlertsInput) { alerts(input: $input) { alerts { hash alertId name description severity findingType protocol chainId createdAt addresses source { transactionHash } } } }`;
  const response = await fetch("https://api.forta.network/graphql", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables: { input: { bots, first: 100, createdSince: 1_800_000 } } }),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  if (data.errors?.length) throw new Error(data.errors[0].message || "GraphQL error");
  return valuesAtPath(data, "data.alerts.alerts").map((item, index) => normalize(item, "Forta", index));
}

export function configuredSources(): ThreatSourceConfig[] {
  const sources: ThreatSourceConfig[] = [];
  if (process.env.THREAT_INTEL_FEED_URL) {
    sources.push({ id: "legacy", name: "Configured feed", url: process.env.THREAT_INTEL_FEED_URL, token: process.env.THREAT_INTEL_FEED_TOKEN, auth: "bearer" });
  }
  try {
    const supplied = JSON.parse(process.env.THREAT_INTEL_SOURCES_JSON || "[]");
    if (Array.isArray(supplied)) {
      sources.push(...supplied.filter((item): item is ThreatSourceConfig => item && typeof item.id === "string" && typeof item.url === "string"));
    }
  } catch { /* invalid config is reflected in source health */ }
  return sources;
}

export async function collectThreatIntel(sources: ThreatSourceConfig[], includeForta = true): Promise<ThreatIntelResult> {
  const fortaConfigured = includeForta && Boolean(process.env.FORTA_API_KEY && process.env.FORTA_BOT_IDS);
  const work: Array<{ id: string; name: string; run: () => Promise<ThreatAlert[] | null> }> = [
    ...sources.map((source) => ({ id: source.id, name: source.name || source.id, run: () => genericSource(source) })),
    ...(fortaConfigured ? [{ id: "forta", name: "Forta", run: fortaSource }] : []),
  ];
  if (work.length === 0) return { configured: false, alerts: [], sources: [] };
  const settled = await Promise.allSettled(work.map((source) => source.run()));
  const health: SourceHealth[] = settled.map((result, index) => ({
    id: work[index].id,
    name: work[index].name,
    status: result.status === "fulfilled" && result.value !== null ? "live" : result.status === "fulfilled" ? "unconfigured" : "error",
    count: result.status === "fulfilled" && result.value ? result.value.length : 0,
    error: result.status === "rejected" ? String(result.reason?.message || result.reason) : undefined,
  }));
  const seen = new Set<string>();
  const alerts = settled
    .flatMap((result) => (result.status === "fulfilled" && result.value ? result.value : []))
    .filter((alert) => {
      const key = `${alert.tx || alert.id}:${alert.type}:${alert.src}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts))
    .slice(0, 200);
  return { configured: true, alerts, sources: health };
}
