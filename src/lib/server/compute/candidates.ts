import type { SandboxProvider } from "@/lib/server/sandbox/types";
import { computeEdition } from "@edition/compute";
import { computeSandboxProvider } from "./provider";
import { listAgents, pickAgent, type AgentRow } from "./store";

/**
 * The org's paired machines as one sandbox candidate: the least busy machine that is online,
 * ready, not paused and allowed to run `module`; in ChainRivals Cloud, the hosted pool when the
 * workspace's plan includes it and no own machine is free. Null when nothing is available (then
 * other providers are used).
 */
export async function computeCandidate(module: string, orgId?: string | null): Promise<{ provider: SandboxProvider; agent: AgentRow } | null> {
  if (!orgId) return null;
  const own = await listAgents(orgId).catch(() => [] as AgentRow[]);
  const gates = await Promise.all(own.map((a) => computeEdition.policy.agentGate(a).catch(() => ({ paused: false }))));
  let agent = pickAgent(own.filter((_, i) => !gates[i].paused), { module });
  let target: "org" | "hosted" = "org";
  const pool = computeEdition.hostedPool;
  if (!agent && pool) {
    const ok = await pool.assertCanQueue(orgId, "session").then(() => true, () => false);
    if (ok) {
      agent = pickAgent(await pool.listAgents().catch(() => [] as AgentRow[]));
      target = "hosted";
    }
  }
  if (!agent) return null;
  const provider = computeSandboxProvider({ orgId, agentId: agent.id, target, module });
  // Order and failover by what this machine's VM actually enforces.
  const egress = agent.egress === "dynamic" || agent.egress === "static" ? agent.egress : "none";
  return { provider: { ...provider, egressEnforcement: egress }, agent };
}
