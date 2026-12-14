import { afterEach, describe, expect, it, vi } from "vitest";
import { clearWebWatchCache, guessProtocol, hitToEvent, parseUsd, pullWebIncidents, webWatchQuery } from "./webIntel";
import { exaAdapter } from "../providers/exa";
import { tavilyAdapter } from "../providers/tavily";

const hit = (title: string, snippet: string, extra: Record<string, unknown> = {}) => ({
  id: "h", provider: "exa", url: `https://rekt.news/${title.length}`, title, snippet, retrievedAt: "2026-12-06T10:00:00Z", verificationStatus: "unverified_web" as const, ...extra,
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearWebWatchCache();
});

describe("web incident watch", () => {
  it("parses amounts, protocols and severity", () => {
    expect(parseUsd("drained $12.5 million from")).toBe(12_500_000);
    expect(parseUsd("lost $800K")).toBe(800_000);
    expect(parseUsd("no money")).toBeNull();
    expect(guessProtocol("Acme Finance exploited for $2M in flash loan attack")).toBe("Acme Finance");
    expect(guessProtocol("Hackers drain $5M from Zeta Bridge")).toBe("Zeta Bridge");
    const e = hitToEvent(hit("Acme Finance exploited for $12M on Arbitrum", "Reentrancy in vault. Attacker 0x1111111111111111111111111111111111111111", { publishedAt: "2026-12-05T08:00:00Z" }), "Exa")!;
    expect(e).toMatchObject({ severity: "critical", type: "web_report:reentrancy", entities: { chain: "Arbitrum", address: "0x1111111111111111111111111111111111111111" }, occurredAt: "2026-12-05T08:00:00.000Z" });
    expect(e.source).toBe("Exa (web, unverified)");
    expect((e.raw as any).verificationStatus).toBe("unverified_web");
    expect(e.message).toMatch(/Unverified web report/);
    expect(hitToEvent(hit("Weekly market recap", "prices went up"), "Exa")).toBeNull();
  });

  it("builds a recent, domain-limited query and caches pulls", async () => {
    const q = webWatchQuery({}, new Date("2026-12-06T12:00:00Z"));
    expect(q.filters?.startDate).toBe("2026-12-04T12:00:00.000Z");
    expect(q.filters?.domains).toContain("rekt.news");
    expect(q.intent).toBe("watch_incidents");
    const search = vi.fn(async () => [hit("Beta Protocol hacked for $3 million", "oracle manipulation")]);
    const a = await pullWebIncidents("Exa", "k", {}, search);
    const b = await pullWebIncidents("Exa", "k", {}, search);
    expect(a).toHaveLength(1);
    expect(b).toBe(a);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("Exa and Tavily pull through their own APIs", async () => {
    const bodies: Record<string, any> = {};
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: any) => {
      bodies[url] = JSON.parse(init.body);
      if (url.includes("exa.ai")) return new Response(JSON.stringify({ results: [{ url: "https://x.com/a", title: "Gamma DEX drained of $1.2M", highlights: ["flash loan attack"], publishedDate: "2026-12-06T01:00:00Z" }] }));
      return new Response(JSON.stringify({ results: [{ url: "https://y.com/b", title: "Delta lending exploited", content: "$400K stolen via price manipulation", published_date: "2026-12-05" }] }));
    }));
    const exa = await exaAdapter.pull!({ api_key: "e" }, {});
    expect(exa[0]).toMatchObject({ severity: "high", type: "web_report:flash_loan" });
    expect(bodies["https://api.exa.ai/search"]).toMatchObject({ type: "auto", contents: { highlights: true, maxAgeHours: 24 } });
    expect(bodies["https://api.exa.ai/search"].startPublishedDate).toBeTruthy();
    const tav = await tavilyAdapter.pull!({ api_key: "t" }, { watchQuery: "lending exploit", lookbackHours: 24 });
    expect(tav[0].severity).toBe("medium");
    expect(bodies["https://api.tavily.com/search"]).toMatchObject({ topic: "news", query: "lending exploit" });
    expect(bodies["https://api.tavily.com/search"].start_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(exaAdapter.manifest.compatibleModules).toContain("threat_monitor");
    expect(tavilyAdapter.manifest.capabilities.map((c) => c.id)).toContain("threat.intel.pull");
  });
});
