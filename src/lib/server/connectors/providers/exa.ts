import { createHash } from "node:crypto";
import type { ConnectorAdapter, NormalizedResearchHit, ResearchQuery } from "../types";
import { pullWebIncidents } from "../capabilities/webIntel";

export const exaAdapter: ConnectorAdapter = {
  manifest: {
    id: "exa",
    name: "Exa",
    tagline: "Neural web search for threat intel, exploit research and OSINT",
    description:
      "Search the public web for security research, incident reports, advisories, and technical write-ups. Grant it to Threat Monitor to watch the web for newly reported exploits, to Exploit Intel for enrichment, and to Investigator for OSINT on case addresses. Results are labeled unverified_web and are never treated as confirmed on-chain evidence.",
    category: "web_research",
    icon: "Search",
    publisher: "ChainRivals",
    authKind: "api_key",
    scope: "org",
    featured: true,
    capabilities: [
      { id: "web_research.search", label: "Search the public web", description: "Run Exa searches on your behalf" },
      { id: "web_research.fetch", label: "Fetch page contents", description: "Retrieve highlights/text for known URLs" },
      { id: "threat.intel.pull", label: "Watch the web for new incidents", description: "Recent exploit reports become unverified Threat Monitor alerts" },
    ],
    compatibleModules: ["threat_monitor", "watchtower", "exploit_intel", "investigator", "agents"],
    docsUrl: "https://exa.ai/docs",
    credentialFields: [{ key: "api_key", label: "Exa API key", type: "password", required: true }],
  },
  validateConfig(_config, credentials) {
    return credentials.api_key ? null : "API key is required.";
  },
  async healthCheck(credentials) {
    try {
      await exaSearch({ query: "chainrivals health check", prefer: { depth: "lite" }, filters: { maxResults: 1 } }, credentials.api_key);
      return { ok: true, health: "healthy", message: "Exa API reachable." };
    } catch (error: any) {
      return { ok: false, health: "error", message: error?.message || "Exa health check failed." };
    }
  },
  async search(query, credentials) {
    return exaSearch(query, credentials.api_key);
  },
  async fetchUrls(urls, credentials) {
    return exaContents(urls, credentials.api_key);
  },
  async pull(credentials, config) {
    return pullWebIncidents("Exa", credentials.api_key, config || {}, (q) => exaSearch(q, credentials.api_key));
  },
};

async function exaSearch(query: ResearchQuery, apiKey: string): Promise<NormalizedResearchHit[]> {
  const type = query.prefer?.depth === "deep" ? "deep" : query.prefer?.depth === "lite" ? "lite" : "auto";
  const body: Record<string, unknown> = {
    query: query.query,
    type,
    numResults: Math.min(query.filters?.maxResults || 8, 20),
    contents: {
      highlights: true,
      text: { maxCharacters: 1200 },
      ...(query.prefer?.freshHours ? { maxAgeHours: Math.max(1, Math.round(query.prefer.freshHours)) } : {}),
    },
  };
  if (query.filters?.domains?.length) body.includeDomains = query.filters.domains;
  if (query.filters?.startDate) body.startPublishedDate = query.filters.startDate;
  if (query.filters?.endDate) body.endPublishedDate = query.filters.endDate;

  const response = await fetch("https://api.exa.ai/search", {
    method: "POST",
    headers: { "x-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(`${err?.error || `Exa HTTP ${response.status}`}${err?.tag ? ` (${err.tag})` : ""}`);
  }
  const data = await response.json();
  const now = new Date().toISOString();
  return (data.results || []).map((item: any): NormalizedResearchHit => normalizeHit("exa", item, now));
}

async function exaContents(urls: string[], apiKey: string): Promise<NormalizedResearchHit[]> {
  if (!urls.length) return [];
  const response = await fetch("https://api.exa.ai/contents", {
    method: "POST",
    headers: { "x-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({ urls: urls.slice(0, 5), text: { maxCharacters: 2000 }, highlights: true }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(`${err?.error || `Exa contents HTTP ${response.status}`}${err?.tag ? ` (${err.tag})` : ""}`);
  }
  const data = await response.json();
  const now = new Date().toISOString();
  return (data.results || []).map((item: any): NormalizedResearchHit => normalizeHit("exa", item, now));
}

function normalizeHit(provider: string, item: any, now: string): NormalizedResearchHit {
  const url = String(item.url || "");
  const title = String(item.title || url);
  const snippet = String(item.highlights?.[0] || item.text || item.summary || "").slice(0, 2000);
  return {
    id: createHash("sha256").update(`${provider}|${url}|${title}`).digest("hex").slice(0, 24),
    provider,
    url,
    title,
    snippet,
    publishedAt: item.publishedDate || undefined,
    retrievedAt: now,
    score: typeof item.score === "number" ? item.score : undefined,
    verificationStatus: "unverified_web",
  };
}
