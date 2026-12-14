import { NextResponse } from "next/server";
import { computeError, readJson, requireComputeCaller } from "@/lib/server/compute/http";
import { cancelJob, getJob, jobEvents, publicJob, setWatcherPaused } from "@/lib/server/compute/store";
import { computeEdition } from "@edition/compute";
import { cancelRemoteJob } from "@/lib/server/compute/remote";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** Job with its events (logs, findings, status changes); `?after=<eventId>` for new events only. */
export async function GET(request: Request, { params }: Ctx) {
  const caller = await requireComputeCaller(request);
  if (caller instanceof NextResponse) return caller;
  const { id } = await params;
  const job = await getJob(id, caller.orgId);
  if (!job) return NextResponse.json({ error: "Job not found." }, { status: 404 });
  const after = Number(new URL(request.url).searchParams.get("after")) || undefined;
  const events = await jobEvents(id, { afterId: after, limit: 500 });
  return NextResponse.json({ job: publicJob(job), events });
}

/** { action: "cancel" | "pause" | "resume" } */
export async function POST(request: Request, { params }: Ctx) {
  const caller = await requireComputeCaller(request);
  if (caller instanceof NextResponse) return caller;
  const { id } = await params;
  const body = await readJson<{ action?: string }>(request);
  if (body instanceof NextResponse) return body;
  try {
    const job = await getJob(id, caller.orgId);
    if (!job) return NextResponse.json({ error: "Job not found." }, { status: 404 });
    if (!caller.isAdmin && job.created_by !== caller.userId) return NextResponse.json({ error: "Only admins and the job's creator can change it." }, { status: 403 });
    if (body.action === "cancel") {
      if (job.target === "cloud") await cancelRemoteJob(job);
      const cancelled = await cancelJob(caller.orgId, id);
      await computeEdition.audit({ orgId: caller.orgId, actor: { type: "user", id: caller.userId }, action: "job.cancelled", target: { type: "job", id, name: job.name } });
      return NextResponse.json({ job: publicJob(cancelled) });
    }
    if (body.action === "pause" || body.action === "resume") {
      if (job.target === "cloud") return NextResponse.json({ error: "Pause and resume this watcher in ChainRivals Cloud, or cancel it here." }, { status: 400 });
      const changed = await setWatcherPaused(caller.orgId, id, body.action === "pause");
      await computeEdition.audit({ orgId: caller.orgId, actor: { type: "user", id: caller.userId }, action: `job.${body.action}d`, target: { type: "job", id, name: job.name } });
      return NextResponse.json({ job: publicJob(changed) });
    }
    return NextResponse.json({ error: "action must be cancel, pause or resume." }, { status: 400 });
  } catch (e) {
    return computeError(e);
  }
}
