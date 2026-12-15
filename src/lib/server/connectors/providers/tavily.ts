import { createHash } from "node:crypto";
import type { ConnectorAdapter, NormalizedResearchHit, ResearchQuery } from "../types";
import { pullWebIncidents } from "../capabilities/webIntel";

export const tavilyAdapter: ConnectorAdapter = {
  manifest: {
    id: "tavily",
    name: "Tavily",
    tagline: "Agent-oriented web search and URL extract",
    description:
      "Search and extract public web content. Grant it to Threat Monitor to watch the news for newly reported exploits, to Exploit Intel for enrichment, and to Investigator for OSINT on case addresses. Results are unverified_web leads with citations—never confirmed incidents by themselves.",
    category: "web_research",
    icon: "Globe",
    publisher: "ChainRivals",
    authKind: "api_key",
    scope: "org",
    featured: true,
    capabilities: [
      { id: "web_research.search", label: "Search the public web" },
      { id: "web_research.fetch", label: "Extract URL content" },
      { id: "threat.intel.pull", label: "Watch the news for new incidents", description: "Recent exploit reports become unverified Threat Monitor alerts" },
    ],
    compatibleModules: ["threat_monitor", "watchtower", "exploit_intel", "investigator", "agents"],
    docsUrl: "https://docs.tavily.com",
    credentialFields: [{ key: "api_key", label: "Tavily API key", type: "password", required: true, placeholder: "tvly-…" }],
  },
  validateConfig(_config, credentials) {
    return credentials.api_key ? null : "API key is required.";
  },
  async healthCheck(credentials) {
    try {
      await tavilySearch({ query: "blockchain security", filters: { maxResults: 1 }, prefer: { depth: "lite" } }, credentials.api_key);
      return { ok: true, health: "healthy", message: "Tavily API reachable." };
    } catch (error: any) {
      return { ok: false, health: "error", message: error?.message || "Tavily health check failed." };
    }
  },
  async search(query, credentials) {
    return tavilySearch(query, credentials.api_key);
  },
  async fetchUrls(urls, credentials) {
    return tavilyExtract(urls, credentials.api_key);
  },
  async pull(credentials, config) {
    return pullWebIncidents("Tavily", credentials.api_key, config || {}, (q) => tavilySearch(q, credentials.api_key));
  },
};

async function tavilySearch(query: ResearchQuery, apiKey: string): Promise<NormalizedResearchHit[]> {
  const depth = query.prefer?.depth === "deep" ? "advanced" : query.prefer?.depth === "lite" ? "basic" : "basic";
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      query: query.query,
      search_depth: depth,
      max_results: Math.min(query.filters?.maxResults || 8, 20),
      include_domains: query.filters?.domains,
      ...(query.intent === "watch_incidents" ? { topic: "news" } : {}),
      ...(query.filters?.startDate ? { start_date: query.filters.startDate.slice(0, 10) } : {}),
      ...(query.filters?.endDate ? { end_date: query.filters.endDate.slice(0, 10) } : {}),
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err?.detail?.error || `Tavily HTTP ${response.status}`);
  }
  const data = await response.json();
  const now = new Date().toISOString();
  return (data.results || []).map((item: any): NormalizedResearchHit => ({
    id: createHash("sha256").update(`tavily|${item.url}|${item.title}`).digest("hex").slice(0, 24),
    provider: "tavily",
    url: String(item.url || ""),
    title: String(item.title || item.url || ""),
    snippet: String(item.content || "").slice(0, 2000),
    publishedAt: item.published_date || undefined,
    retrievedAt: now,
    score: typeof item.score === "number" ? item.score : undefined,
    verificationStatus: "unverified_web",
  }));
}

async function tavilyExtract(urls: string[], apiKey: string): Promise<NormalizedResearchHit[]> {
  if (!urls.length) return [];
  const response = await fetch("https://api.tavily.com/extract", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ urls: urls.slice(0, 5) }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err?.detail?.error || `Tavily extract HTTP ${response.status}`);
  }
  const data = await response.json();
  const now = new Date().toISOString();
  return (data.results || []).map((item: any): NormalizedResearchHit => ({
    id: createHash("sha256").update(`tavily|${item.url}|extract`).digest("hex").slice(0, 24),
    provider: "tavily",
    url: String(item.url || ""),
    title: String(item.url || ""),
    snippet: String(item.raw_content || item.content || "").slice(0, 2000),
    retrievedAt: now,
    verificationStatus: "unverified_web",
  }));
}
