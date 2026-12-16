import { describe, expect, it } from "vitest";
import { casesToSecurityTasks, contractsToCustomResources, dropGuard, monitoringMode, vantaLinkBase, vantaPriority } from "./vantaMapping";

const NOW = Date.parse("2026-12-16T10:00:00Z");
const base = "https://cr.example";

describe("Vanta mapping", () => {
  it("maps severity to Vanta priorities", () => {
    expect(["critical", "high", "medium", "low", "info", null].map(vantaPriority)).toEqual(["P0", "P1", "P2", "P3", "P4", "P4"]);
  });

  it("needs an https link base", () => {
    expect(vantaLinkBase(null, { APP_URL: "https://cr.example/" })).toBe("https://cr.example");
    expect(vantaLinkBase("https://override.example", { APP_URL: "https://cr.example" })).toBe("https://override.example");
    expect(vantaLinkBase(null, { APP_URL: "http://localhost:3000", NEXT_PUBLIC_APP_URL: "https://public.example" })).toBe("https://public.example");
    expect(() => vantaLinkBase(null, { APP_URL: "http://localhost:3000" })).toThrow(/https/);
  });

  it("reports how each contract is watched", () => {
    expect(monitoringMode({ stream_seen_at: "2026-12-16T09:55:00Z", last_block: 5 }, NOW)).toBe("live");
    expect(monitoringMode({ stream_seen_at: "2026-12-16T08:00:00Z", last_block: 5 }, NOW)).toBe("polling");
    expect(monitoringMode({ stream_seen_at: null, last_block: null }, NOW)).toBe("alerts_feed");
  });

  it("sends one record per chain + address, with 30-day alert counts", () => {
    const contracts = [
      { id: "m1", chain: "ethereum", address: "0xAbC", label: "Vault", created_at: "2026-12-01T00:00:00Z", last_alert_at: "2026-12-10T00:00:00Z", last_block: 9, stream_seen_at: null },
      { id: "m2", chain: "Ethereum", address: "0xabc", label: null, created_at: "2026-12-02T00:00:00Z", last_alert_at: "2026-12-12T00:00:00Z", last_block: null, stream_seen_at: "2026-12-16T09:58:00Z" },
      { id: "m3", chain: "base", address: "0xdef", label: null, created_at: "2026-12-03T00:00:00Z", last_alert_at: null, last_block: null, stream_seen_at: null },
    ];
    const alerts = new Map([
      ["m1", { total: 3, critical: 1, high: 1 }],
      ["m2", { total: 2, critical: 0, high: 2 }],
    ]);
    const out = contractsToCustomResources(contracts, alerts, base, NOW);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({
      displayName: "Vault (ethereum)",
      uniqueId: "chainrivals:contract:ethereum:0xabc",
      externalUrl: "https://cr.example/monitor?contract=m1",
      customProperties: { chain: "ethereum", alerts30d: 5, criticalAlerts30d: 1, highAlerts30d: 3, monitoring: "live", lastAlertAt: "2026-12-12T00:00:00.000Z" },
    });
    expect(out[1].displayName).toBe("base 0xdef");
    expect(out[1].customProperties).not.toHaveProperty("lastAlertAt");
    expect(out[1].customProperties).toMatchObject({ alerts30d: 0, monitoring: "alerts_feed" });
  });

  it("turns cases and their tasks into Security Tasks, leaving drills out", () => {
    const cases = [
      { id: "c1", title: "Bridge drained", severity: "critical", status: "investigating", phase: "containment", category: "exploit", source: "incident_mode", created_at: "2026-12-14T00:00:00Z", updated_at: "2026-12-15T00:00:00Z", creator_email: "kevin@lesom.example" },
      { id: "c2", title: "Phishing report", severity: "low", status: "resolved", source: "manual", created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-03T00:00:00Z" },
      { id: "d1", title: "Drill", severity: "high", status: "open", source: "drill", created_at: "2026-12-05T00:00:00Z", updated_at: "2026-12-05T00:00:00Z" },
    ];
    const tasks = [
      { id: "t1", investigation_id: "c1", title: "Send freeze requests", status: "done", created_at: "2026-12-14T01:00:00Z", updated_at: "2026-12-14T02:00:00Z", assignee_email: "ana@lesom.example" },
      { id: "t2", investigation_id: "c1", title: "Notify users", status: "open", created_at: "2026-12-14T01:00:00Z", updated_at: "2026-12-14T01:00:00Z" },
      { id: "t3", investigation_id: "d1", title: "Drill task", status: "open", created_at: "2026-12-05T00:00:00Z", updated_at: "2026-12-05T00:00:00Z" },
    ];
    const out = casesToSecurityTasks(cases, tasks, base);
    expect(out.map((t) => t.uniqueId)).toEqual(["chainrivals:case:c1", "chainrivals:case:c2", "chainrivals:case-task:t1", "chainrivals:case-task:t2"]);
    expect(out[0]).toMatchObject({ taskState: "IN_PROGRESS", priority: "P0", assignees: ["kevin@lesom.example"], externalUrl: "https://cr.example/investigator/cases/c1" });
    expect(out[0]).not.toHaveProperty("closedTimestamp");
    expect(out[0].labels).toEqual(["chainrivals", "incident", "severity:critical", "category:exploit", "phase:containment"]);
    expect(out[1]).toMatchObject({ taskState: "CLOSED", priority: "P3", closedTimestamp: "2026-12-03T00:00:00.000Z", creator: "ChainRivals", assignees: [] });
    expect(out[2]).toMatchObject({ taskState: "CLOSED", priority: "P0", assignees: ["ana@lesom.example"], closedTimestamp: "2026-12-14T02:00:00.000Z" });
    expect(out[3]).toMatchObject({ taskState: "OPEN", priority: "P0" });
    expect(out[3]).not.toHaveProperty("closedTimestamp");
  });

  it("holds a sync that would wipe or halve what Vanta has", () => {
    expect(dropGuard(undefined, 0)).toBeNull(); // first sync
    expect(dropGuard(0, 0)).toBeNull();
    expect(dropGuard(3, 0)).toMatch(/all 3/);
    expect(dropGuard(4, 1)).toBeNull(); // small sets change legitimately
    expect(dropGuard(10, 6)).toBeNull();
    expect(dropGuard(10, 4)).toMatch(/remove 6 of 10/);
    expect(dropGuard(10, 12)).toBeNull();
  });

  it("reports the real close time, not the last edit", () => {
    const out = casesToSecurityTasks(
      [{ id: "c", title: "t", severity: "high", status: "resolved", created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-20T00:00:00Z", closed_at: "2026-12-02T00:00:00Z" }],
      [{ id: "k", investigation_id: "c", title: "x", status: "done", created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-20T00:00:00Z", completed_at: "2026-12-01T12:00:00Z" }],
      base,
    );
    expect(out.map((t) => t.closedTimestamp)).toEqual(["2026-12-02T00:00:00.000Z", "2026-12-01T12:00:00.000Z"]);
  });
});
