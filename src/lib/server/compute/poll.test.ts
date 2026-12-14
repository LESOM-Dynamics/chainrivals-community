import { describe, expect, it, vi, beforeEach } from "vitest";

const store = vi.hoisted(() => ({
  recordHeartbeat: vi.fn(),
  claimOps: vi.fn(),
  claimJobs: vi.fn(),
  hasOpenSession: vi.fn(),
  countActiveJobs: vi.fn(),
  approvedJobIds: vi.fn(),
  settingsFor: vi.fn(() => ({ paused: false, allowAgentTasks: false, agentTaskApproval: "always", modules: [], name: "m" })),
}));
vi.mock("./store", async (importOriginal) => ({ ...store, busySlots: (await importOriginal<typeof import("./store")>()).busySlots }));
import { handleAgentPoll } from "./poll";

const agent = { id: "a1", capacity: 2, paused: false, state: "ready" } as any;

describe("handleAgentPoll", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store.recordHeartbeat.mockResolvedValue({ agent, cancel: [] });
    store.hasOpenSession.mockResolvedValue(false);
    store.claimOps.mockResolvedValue([]);
    store.claimJobs.mockResolvedValue([]);
    store.countActiveJobs.mockResolvedValue(2);
    store.approvedJobIds.mockResolvedValue([]);
  });

  it("returns new work as soon as there is some", async () => {
    store.claimJobs.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: "j1" }]);
    const res = await handleAgentPoll(agent, { waitMs: 20_000, running: [] }, { sleep: async () => undefined });
    expect(res.jobs).toEqual([{ id: "j1" }]);
    expect(store.claimJobs).toHaveBeenCalledWith("a1", 2);
  });

  it("never claims work for an agent that hung up", async () => {
    const ctl = new AbortController();
    ctl.abort();
    const res = await handleAgentPoll(agent, { waitMs: 20_000 }, { sleep: async () => undefined, signal: ctl.signal });
    expect(res.jobs).toEqual([]);
    expect(store.claimJobs).not.toHaveBeenCalled();
    expect(store.claimOps).not.toHaveBeenCalled();
  });

  it("gives a machine that is still starting its VM sandbox steps but no new jobs, and respects free slots", async () => {
    store.recordHeartbeat.mockResolvedValue({ agent: { ...agent, state: "starting" }, cancel: [] });
    await handleAgentPoll(agent, { waitMs: 0 }, { sleep: async () => undefined });
    expect(store.claimOps).toHaveBeenCalled();
    expect(store.claimJobs).not.toHaveBeenCalled();
    store.recordHeartbeat.mockResolvedValue({ agent, cancel: [] });
    await handleAgentPoll(agent, { waitMs: 0, running: ["x", "y"] }, { sleep: async () => undefined });
    expect(store.claimJobs).not.toHaveBeenCalled(); // no free slot: nothing is claimed
  });

  it("hands a new job out as soon as a running one finishes during the held poll", async () => {
    store.countActiveJobs.mockResolvedValueOnce(2).mockResolvedValueOnce(1);
    store.claimJobs.mockImplementation(async (_id: string, n: number) => (n > 0 ? [{ id: "next" }] : []));
    const res = await handleAgentPoll(agent, { waitMs: 20_000, running: ["x", "y"] }, { sleep: async () => undefined });
    expect(res.jobs).toEqual([{ id: "next" }]);
  });

  it("does not let watchers waiting between scans block new jobs", async () => {
    store.claimJobs.mockResolvedValueOnce([{ id: "j1" }]);
    const res = await handleAgentPoll(agent, { running: ["w1", "w2"], busy: 0, free: 2, waitMs: 0 } as any, { sleep: async () => {} });
    expect(store.claimJobs).toHaveBeenCalledWith("a1", 2);
    expect(res.jobs).toHaveLength(1);
  });

  it("tells the machine at once when a waiting task was approved in ChainRivals", async () => {
    store.approvedJobIds.mockResolvedValueOnce(["t1"]);
    const res = await handleAgentPoll(agent, { running: ["t1"], busy: 1, free: 1, waitMs: 20_000 } as any, { sleep: async () => {} });
    expect(res.approved).toEqual(["t1"]);
    expect(store.approvedJobIds).toHaveBeenCalledWith("a1", ["t1"]);
  });
});
