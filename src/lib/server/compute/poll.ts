import { computeEdition } from "@edition/compute";
import { approvedJobIds, busySlots, claimJobs, claimOps, countActiveJobs, hasOpenSession, recordHeartbeat, settingsFor, type AgentRow } from "./store";
import { MAX_POLL_WAIT_MS, type AgentPollRequest, type AgentPollResponse } from "./types";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * One agent long-poll: record the heartbeat, then hand out sandbox steps and new jobs as soon as
 * there are any, or return empty after `waitMs`. While the machine has a sandbox session open,
 * steps are checked every 150 ms so a PoC run is not slowed down by the polling.
 */
export async function handleAgentPoll(
  agentRow: AgentRow,
  req: AgentPollRequest,
  deps: { sleep?: (ms: number) => Promise<void>; signal?: AbortSignal } = {},
): Promise<AgentPollResponse> {
  const wait = deps.sleep || sleep;
  const { agent, cancel } = await recordHeartbeat(agentRow, req);
  // Workspace rules (Cloud): a paused group, or outside the group's schedule, pauses the machine.
  const gateNow = () => computeEdition.policy.agentGate(agent).catch(() => ({ paused: false }) as { paused: boolean; reason?: string });
  const gate = await gateNow();
  const settings = { ...settingsFor(agent), ...(gate.paused ? { paused: true, pausedReason: gate.reason || "Paused by a workspace rule." } : {}) };
  const waitMs = Math.max(0, Math.min(Number(req.waitMs) || 0, MAX_POLL_WAIT_MS));
  const deadline = Date.now() + waitMs;
  const capacityLeft = Math.max(0, agent.capacity - busySlots(req));
  let free = Math.max(0, Math.min(typeof req.free === "number" ? req.free : capacityLeft, capacityLeft));
  // A machine still starting its VM takes no new work yet (sandbox steps for open sessions still flow).
  const canTakeJobs = !settings.paused && agent.state === "ready";

  let fast = await hasOpenSession(agent.id);
  let lastSessionCheck = Date.now();
  for (;;) {
    // The agent hung up (crashed, restarted, network drop): hand nothing to a dead connection.
    if (deps.signal?.aborted) return { jobs: [], ops: [], cancel, approved: [], settings, serverTime: new Date().toISOString() };
    const ops = await claimOps(agent.id);
    // A job that finished while this poll was held frees its slot now, not on the next poll.
    if (canTakeJobs && free === 0) free = Math.max(0, agent.capacity - (await countActiveJobs(agent.id)));
    // Re-check workspace rules before handing out work: a group paused while this poll is held applies at once.
    const jobs = canTakeJobs && free > 0 && !(await gateNow()).paused ? await claimJobs(agent.id, free) : [];
    const approved = await approvedJobIds(agent.id, req.running);
    if (ops.length || jobs.length || cancel.length || approved.length || Date.now() >= deadline) {
      return { jobs, ops, cancel, approved, settings, serverTime: new Date().toISOString() };
    }
    await wait(fast ? 150 : 1000);
    if (Date.now() - lastSessionCheck > 2000) {
      fast = await hasOpenSession(agent.id);
      lastSessionCheck = Date.now();
    }
  }
}
