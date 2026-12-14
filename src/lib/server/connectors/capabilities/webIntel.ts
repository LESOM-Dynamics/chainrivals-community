import { createHash } from "node:crypto";
import type { CanonicalEvent, NormalizedResearchHit, ResearchQuery } from "../types";

/**
 * Web incident watch: turns recent web reports (exploit write-ups, security firm alerts,
 * news) found by a web research connector (Exa, Tavily) into Threat Monitor alerts.
 *
 * Every alert is an unverified lead (type "web_report", verificationStatus unverified_web):
 * it says someone reported an incident, never that one happened. Results are cached per
 * provider and key so a busy Threat Monitor does not spend search credits on every poll.
 */

export const WEB_WATCH_DOMAINS = [
  "rekt.news",
  "immunefi.com",
  "blocksec.com",
  "peckshield.com",
  "certik.com",
  "slowmist.com",
  "halborn.com",
  "cyvers.ai",
  "beosin.com",
  "hacken.io",
  "chainalysis.com",
  "elliptic.co",
  "trmlabs.com",
  "theblock.co",
  "coindesk.com",
  "cointelegraph.com",
  "decrypt.co",
  "dlnews.com",
  "protos.com",
  "github.com/advisories",
];

export const DEFAULT_WATCH_QUERY = "DeFi protocol exploited hacked drained stolen funds attacker smart contract vulnerability";

const CHAIN_WORDS: Array<[RegExp, string]> = [
  [/\bethereum\b|\beth mainnet\b/i, "Ethereum"],
  [/\bsolana\b/i, "Solana"],
  [/\bbase\b(?= (chain|network|l2))|\bon base\b/i, "Base"],
  [/\barbitrum\b/i, "Arbitrum"],
  [/\boptimism\b/i, "Optimism"],
  [/\bpolygon\b/i, "Polygon"],
  [/\bbnb chain\b|\bbsc\b|\bbinance smart chain\b/i, "BNB Chain"],
  [/\bavalanche\b/i, "Avalanche"],
  [/\bsui\b/i, "Sui"],
  [/\baptos\b/i, "Aptos"],
  [/\btron\b/i, "Tron"],
  [/\bbitcoin\b/i, "Bitcoin"],
];

const TYPE_WORDS: Array<[RegExp, string]> = [
  [/flash ?loan/i, "flash_loan"],
  [/reentran/i, "reentrancy"],
  [/oracle|price manipulat/i, "oracle_manipulation"],
  [/private key|key compromise|compromised key|multisig/i, "key_compromise"],
  [/bridge/i, "bridge_exploit"],
  [/phishing|drainer|approval/i, "phishing"],
  [/rug ?pull|exit scam/i, "rug_pull"],
  [/front-?end|dns|supply chain|npm/i, "supply_chain"],
  [/governance/i, "governance_attack"],
];

/** "$12.5 million", "$800K", "USD 3 billion" → dollars. */
export function parseUsd(text: string): number | null {
  const m = text.match(/(?:\$|usd\s?)\s?([\d,.]+)\s?(billion|bn|million|mn|m|thousand|k)?\b/i);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  const unit = (m[2] || "").toLowerCase();
  const mult = unit.startsWith("b") ? 1e9 : unit === "million" || unit === "mn" || unit === "m" ? 1e6 : unit === "thousand" || unit === "k" ? 1e3 : 1;
  return n * mult;
}

/** Protocol name from headlines like "Acme Finance exploited for $2M" / "Hackers drain $5M from Acme". */
export function guessProtocol(title: string): string {
  const t = title.replace(/\s+/g, " ").trim();
  const before = t.match(/^([A-Z][\w.\- ]{1,40}?)\s+(?:suffers|exploited|hacked|drained|loses|was|hit|attacked|halts|pauses)/);
  if (before) return before[1].trim();
  const from = t.match(/\b(?:from|on|of)\s+([A-Z][\w.\-]{1,30}(?:\s[A-Z][\w.\-]{1,20})?)/);
  if (from) return from[1].trim();
  return "Unknown";
}

export function severityFor(usd: number | null, text: string): CanonicalEvent["severity"] {
  if (usd !== null && usd >= 10_000_000) return "critical";
  if (usd !== null && usd >= 1_000_000) return "high";
  if (usd !== null && usd >= 50_000) return "medium";
  return /exploit|hack|drain|stolen/i.test(text) ? "medium" : "low";
}

const INCIDENT_RE = /exploit|hack|drain|stolen|attack|compromis|phish|rug|vulnerab|incident|post-?mortem/i;

export function hitToEvent(hit: NormalizedResearchHit, providerName: string): CanonicalEvent | null {
  const text = `${hit.title}\n${hit.snippet}`;
  if (!INCIDENT_RE.test(text)) return null;
  const usd = parseUsd(text);
  const chain = CHAIN_WORDS.find(([re]) => re.test(text))?.[1];
  const type = TYPE_WORDS.find(([re]) => re.test(text))?.[1] ?? "web_report";
  const address = text.match(/\b0x[a-fA-F0-9]{40}\b/)?.[0];
  const tx = text.match(/\b0x[a-fA-F0-9]{64}\b/)?.[0];
  const occurredAt = hit.publishedAt && !Number.isNaN(Date.parse(hit.publishedAt)) ? new Date(hit.publishedAt).toISOString() : hit.retrievedAt;
  const key = createHash("sha256").update(`web|${hit.url}`).digest("hex").slice(0, 24);
  return {
    id: `web-${key}`,
    idempotencyKey: key,
    source: `${providerName} (web, unverified)`,
    sourceEventId: hit.url,
    severity: severityFor(usd, text),
    type: type === "web_report" ? "web_report" : `web_report:${type}`,
    title: hit.title,
    message: `${hit.title} — ${hit.snippet.replace(/\s+/g, " ").slice(0, 240)} (${hit.url}). Unverified web report: confirm on-chain before acting.`,
    entities: { chain, address, tx },
    occurredAt,
    ingestedAt: new Date().toISOString(),
    raw: {
      protocol: guessProtocol(hit.title),
      usdAtRisk: usd,
      url: hit.url,
      provider: hit.provider,
      verificationStatus: "unverified_web",
    },
  };
}

export function webWatchQuery(config: Record<string, unknown>, now = new Date()): ResearchQuery {
  const hours = Math.min(Math.max(Number(config.lookbackHours) || 48, 6), 24 * 14);
  const domains = Array.isArray(config.domains) && config.domains.length ? (config.domains as string[]).slice(0, 40) : WEB_WATCH_DOMAINS;
  return {
    query: typeof config.watchQuery === "string" && config.watchQuery.trim() ? config.watchQuery.trim() : DEFAULT_WATCH_QUERY,
    intent: "watch_incidents",
    filters: {
      maxResults: Math.min(Math.max(Number(config.maxResults) || 15, 1), 25),
      domains,
      startDate: new Date(now.getTime() - hours * 3600_000).toISOString(),
    },
    prefer: { depth: "standard", freshHours: Math.min(hours, 24) },
  };
}

const cache = new Map<string, { at: number; events: CanonicalEvent[] }>();

export function clearWebWatchCache() {
  cache.clear();
}

/** Run the watch through one provider's search, with a per-key cache (default 15 minutes). */
export async function pullWebIncidents(
  providerName: string,
  apiKey: string,
  config: Record<string, unknown>,
  search: (q: ResearchQuery) => Promise<NormalizedResearchHit[]>,
): Promise<CanonicalEvent[]> {
  const ttl = Math.max(60, Number(process.env.THREAT_WEB_WATCH_TTL_SECONDS || 900)) * 1000;
  const key = createHash("sha256").update(`${providerName}|${apiKey}|${JSON.stringify(config)}`).digest("hex");
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.events;
  const hits = await search(webWatchQuery(config));
  const events = hits.map((h) => hitToEvent(h, providerName)).filter((e): e is CanonicalEvent => e !== null);
  cache.set(key, { at: Date.now(), events });
  return events;
}
