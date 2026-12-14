import { NextResponse } from "next/server";
import { burstGuard } from "@/lib/server/rateLimit";
import { computeError, readJson, requireComputeCaller } from "@/lib/server/compute/http";
import { queueCommandJob, type CommandJobInput } from "@/lib/server/compute/commands";
import { listJobs, publicJob } from "@/lib/server/compute/store";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const caller = await requireComputeCaller(request);
  if (caller instanceof NextResponse) return caller;
  const kind = new URL(request.url).searchParams.get("kind");
  const jobs = await listJobs(caller.orgId, { kind: kind === "watch" || kind === "command" || kind === "session" ? kind : undefined, limit: 100 });
  return NextResponse.json({ jobs: jobs.map(publicJob) });
}

/** Queue a command or a watcher on one of the workspace's machines. */
export async function POST(request: Request) {
  const limited = burstGuard(request, "compute-jobs-write", 30);
  if (limited) return limited;
  const caller = await requireComputeCaller(request);
  if (caller instanceof NextResponse) return caller;
  const body = await readJson<CommandJobInput>(request);
  if (body instanceof NextResponse) return body;
  try {
    const job = await queueCommandJob({ orgId: caller.orgId, userId: caller.userId, isAdmin: caller.isAdmin, via: "app" }, body);
    return NextResponse.json({ job: publicJob(job) }, { status: 201 });
  } catch (e) {
    return computeError(e);
  }
}
