import { NextResponse } from "next/server";
import { computeError, readJson, requireAgent } from "@/lib/server/compute/http";
import { applyJobUpdate } from "@/lib/server/compute/updates";
import type { JobUpdate } from "@/lib/server/compute/types";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** Status, session info, results, logs and findings for one of the agent's jobs. */
export async function POST(request: Request, { params }: Ctx) {
  const agent = await requireAgent(request);
  if (agent instanceof NextResponse) return agent;
  const { id } = await params;
  const body = await readJson<JobUpdate>(request);
  if (body instanceof NextResponse) return body;
  try {
    const job = await applyJobUpdate(agent, id, body);
    return NextResponse.json({ ok: true, status: job.status });
  } catch (e) {
    return computeError(e);
  }
}
