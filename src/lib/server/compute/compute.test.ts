import { describe, expect, it, vi, beforeEach } from "vitest";
import { busySlots, isOnline, newAgentToken, newPairingCode, normalizePairingCode, pickAgent, publicAgent, sha256, type AgentRow } from "./store";
import { findingKey, normalizeFinding } from "./updates";

function agent(over: Partial<AgentRow> = {}): AgentRow {
  return {
    id: over.id || "a1",
    org_id: "org1",
    paired_by: "u1",
    name: "Laptop",
    kind: "desktop",
    platform: "win32",
    arch: "x64",
    hostname: "LAPTOP",
    version: "0.1.0",
    token_prefix: "cra_abcdef",
    backends: [],
    active_backend: "wsl2",
    state: "ready",
    state_message: null,
    capacity: 2,
    running: 0,
    egress: "dynamic",
    paused: false,
    allow_agent_tasks: false,
    agent_task_approval: "always",
    modules: ["watchtower", "investigator", "agents"],
    last_seen_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
    revoked_at: null,
    ...over,
  };
}

describe("compute tokens and codes", () => {
  it("makes agent tokens with a fixed prefix and length", () => {
    const t = newAgentToken();
    expect(t).toMatch(/^cra_[0-9a-f]{64}$/);
    expect(sha256(t)).toMatch(/^[0-9a-f]{64}$/);
  });
  it("makes readable pairing codes and normalises what people type", () => {
    for (let i = 0; i < 50; i++) {
      const c = newPairingCode();
      expect(c).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
      expect(normalizePairingCode(c.toLowerCase())).toBe(c.replace("-", ""));
    }
    expect(normalizePairingCode(" ab cd-ef gh ")).toBe("ABCDEFGH");
  });
});

describe("pickAgent", () => {
  it("picks an online, ready, unpaused machine with a free slot, least busy first", () => {
    const busy = agent({ id: "busy", running: 1 });
    const idle = agent({ id: "idle", running: 0 });
    expect(pickAgent([busy, idle])?.id).toBe("idle");
  });
  it("skips offline, paused, starting, full and revoked machines", () => {
    const old = new Date(Date.now() - 120_000).toISOString();
    expect(pickAgent([agent({ last_seen_at: old })])).toBeNull();
    expect(pickAgent([agent({ paused: true })])).toBeNull();
    expect(pickAgent([agent({ state: "starting" })])).toBeNull();
    expect(pickAgent([agent({ running: 2 })])).toBeNull();
    expect(pickAgent([agent({ revoked_at: new Date().toISOString() })])).toBeNull();
  });
  it("respects module grants (hosted pool machines serve every module)", () => {
    expect(pickAgent([agent({ modules: ["watchtower"] })], { module: "investigator" })).toBeNull();
    expect(pickAgent([agent({ kind: "hosted", modules: [] })], { module: "investigator" })?.kind).toBe("hosted");
  });
  it("targets one machine when asked", () => {
    expect(pickAgent([agent({ id: "x" }), agent({ id: "y" })], { agentId: "y" })?.id).toBe("y");
  });
});

describe("publicAgent", () => {
  it("reports offline machines as offline and never exposes the token hash", () => {
    const row = agent({ last_seen_at: new Date(Date.now() - 300_000).toISOString() });
    const pub = publicAgent(row);
    expect(pub.online).toBe(false);
    expect(pub.state).toBe("offline");
    expect(JSON.stringify(pub)).not.toContain("token_hash");
    expect(isOnline(agent())).toBe(true);
  });
});

describe("normalizeFinding", () => {
  it("keeps known fields, clamps severity and drops findings without a title", () => {
    expect(normalizeFinding({ severity: "high" })).toBeNull();
    const f = normalizeFinding({ title: "  Drain  ", severity: "apocalyptic", txHash: "0xabc", extra: 1 })!;
    expect(f.title).toBe("Drain");
    expect(f.severity).toBe("medium");
    expect(f.txHash).toBe("0xabc");
    expect(f.extra).toBe(1);
  });
});

describe("busySlots", () => {
  it("uses the slots the machine reports, so idle watchers leave room for other jobs", () => {
    expect(busySlots({ running: ["w1", "w2"], busy: 0 })).toBe(0);
    expect(busySlots({ running: ["w1", "j1"], busy: 1 })).toBe(1);
  });
  it("counts every running job for older agents and never trusts more than it runs", () => {
    expect(busySlots({ running: ["a", "b"] })).toBe(2);
    expect(busySlots({ running: ["a"], busy: 9 })).toBe(1);
    expect(busySlots({ busy: -3, running: ["a"] })).toBe(0);
    expect(busySlots({})).toBe(0);
  });
});

describe("findingKey", () => {
  it("dedupes on the machine's key, else title + transaction, else title", () => {
    expect(findingKey({ title: "Drain", key: "0xabc:1" })).toBe("0xabc:1");
    expect(findingKey({ title: "Drain", txHash: "0x1" })).toBe("Drain|0x1");
    expect(findingKey({ title: "Drain" })).toBe("Drain");
  });
});
