import { NextResponse } from "next/server";
import { burstGuard } from "@/lib/server/rateLimit";
import { computeError, readJson, requireComputeCaller } from "@/lib/server/compute/http";
import { computeEdition } from "@edition/compute";
import { getAgent, listJobs, publicAgent, publicJob, revokeAgent, updateAgentSettings, type AgentSettingsPatch } from "@/lib/server/compute/store";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Ctx) {
  const caller = await requireComputeCaller(request);
  if (caller instanceof NextResponse) return caller;
  const { id } = await params;
  const agent = await getAgent(caller.orgId, id);
  if (!agent) return NextResponse.json({ error: "Machine not found." }, { status: 404 });
  const jobs = await listJobs(caller.orgId, { agentId: id, limit: 50 });
  return NextResponse.json({ machine: publicAgent(agent), jobs: jobs.map(publicJob) });
}

/** Owner settings: name, pause, agent tasks (+ approval), modules, capacity. */
export async function PATCH(request: Request, { params }: Ctx) {
  const limited = burstGuard(request, "compute-machine-write", 30);
  if (limited) return limited;
  const caller = await requireComputeCaller(request);
  if (caller instanceof NextResponse) return caller;
  const { id } = await params;
  const agent = await getAgent(caller.orgId, id);
  if (!agent) return NextResponse.json({ error: "Machine not found." }, { status: 404 });
  if (!caller.isAdmin && agent.paired_by !== caller.userId) return NextResponse.json({ error: "Only admins and the person who paired this machine can change it." }, { status: 403 });
  const body = await readJson<AgentSettingsPatch>(request);
  if (body instanceof NextResponse) return body;
  try {
    const updated = await updateAgentSettings(caller.orgId, id, body);
    await computeEdition.audit({ orgId: caller.orgId, actor: { type: "user", id: caller.userId }, action: "machine.updated", target: { type: "machine", id, name: updated.name }, details: { ...body } });
    return NextResponse.json({ machine: publicAgent(updated) });
  } catch (e) {
    return computeError(e);
  }
}

/** Remove the machine: its token stops working and its jobs are cancelled. */
export async function DELETE(request: Request, { params }: Ctx) {
  const caller = await requireComputeCaller(request);
  if (caller instanceof NextResponse) return caller;
  const { id } = await params;
  const agent = await getAgent(caller.orgId, id);
  if (!agent) return NextResponse.json({ error: "Machine not found." }, { status: 404 });
  if (!caller.isAdmin && agent.paired_by !== caller.userId) return NextResponse.json({ error: "Only admins and the person who paired this machine can remove it." }, { status: 403 });
  try {
    await revokeAgent(caller.orgId, id);
    await computeEdition.audit({ orgId: caller.orgId, actor: { type: "user", id: caller.userId }, action: "machine.removed", target: { type: "machine", id, name: agent.name } });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return computeError(e);
  }
}
