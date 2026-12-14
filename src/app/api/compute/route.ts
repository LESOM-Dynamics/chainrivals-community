import { NextResponse } from "next/server";
import { burstGuard } from "@/lib/server/rateLimit";
import { computeError, requireComputeCaller } from "@/lib/server/compute/http";
import { listAgents, listJobs, publicAgent, publicJob, recentFindings } from "@/lib/server/compute/store";
import { remoteComputeStatus, syncRemoteJobs } from "@/lib/server/compute/remote";
import { computeEdition } from "@edition/compute";
import { agentDownloads } from "@/lib/server/compute/downloads";

export const runtime = "nodejs";

/** Machines, recent jobs, watchers and findings for the signed-in user's workspace. */
export async function GET(request: Request) {
  const limited = burstGuard(request, "compute-read", 120);
  if (limited) return limited;
  const caller = await requireComputeCaller(request);
  if (caller instanceof NextResponse) return caller;
  try {
    // Self-hosted install linked to Cloud: bring its always-on jobs up to date first.
    await syncRemoteJobs({ orgId: caller.orgId }).catch(() => undefined);
    const [agents, jobs, watchers, findings] = await Promise.all([
      listAgents(caller.orgId),
      listJobs(caller.orgId, { limit: 40 }),
      listJobs(caller.orgId, { kind: "watch", limit: 100 }),
      recentFindings(caller.orgId, 30),
    ]);
    const remote = await remoteComputeStatus(caller.orgId).catch(() => null);
    return NextResponse.json({
      orgId: caller.orgId,
      role: caller.role,
      machines: agents.map((a) => publicAgent(a)),
      jobs: jobs.filter((j) => j.kind !== "watch").map(publicJob),
      watchers: watchers.filter((j) => !["cancelled", "denied"].includes(j.status)).map(publicJob),
      findings: findings.map((f) => ({ id: f.id, jobId: f.job_id, ...f.data, at: f.created_at })),
      // Always-on / hosted compute: ChainRivals' hosted pool (Cloud) or, on a self-hosted install, its linked Cloud workspace.
      remote,
      edition: computeEdition.edition,
      downloads: agentDownloads(),
    });
  } catch (e) {
    return computeError(e);
  }
}
