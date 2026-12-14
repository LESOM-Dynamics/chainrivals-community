import { NextResponse } from "next/server";
import { burstGuard } from "@/lib/server/rateLimit";
import { computeError, readJson } from "@/lib/server/compute/http";
import { ComputeError, registerAgent, type RegisterInput } from "@/lib/server/compute/store";
import { computeEdition } from "@edition/compute";
import { COMPUTE_PROTOCOL_VERSION } from "@/lib/server/compute/types";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

export const runtime = "nodejs";

/** `chainrivals-agent pair <code>`: trade a one-time pairing code (or, in ChainRivals Cloud, the hosted pool token) for a machine token. */
export async function POST(request: Request) {
  const limited = burstGuard(request, "compute-register", 10);
  if (limited) return limited;
  if (!getSupabaseAdmin()) return NextResponse.json({ error: "Compute is not configured on this server." }, { status: 503 });
  const body = await readJson<RegisterInput & { poolToken?: string }>(request);
  if (body instanceof NextResponse) return body;
  try {
    let hosted = false;
    if (body.poolToken) {
      // Hosted-pool machines exist only in ChainRivals Cloud.
      if (!computeEdition.hostedPool) throw new ComputeError("This server has no hosted pool. Pair with a code from ChainRivals → Compute.", 400);
      if (!computeEdition.hostedPool.verifyPoolToken(body.poolToken)) throw new ComputeError("Invalid hosted pool token.", 401);
      hosted = true;
    }
    const { poolToken: _ignored, ...input } = body;
    const out = await registerAgent({ ...input, hosted });
    await computeEdition.audit({ orgId: out.orgId, actor: { type: "machine", id: out.agentId }, action: "machine.paired", target: { type: "machine", id: out.agentId, name: input.name || input.hostname || null }, details: { kind: out.kind, platform: input.platform || null } });
    return NextResponse.json({ ...out, protocol: COMPUTE_PROTOCOL_VERSION }, { status: 201 });
  } catch (e) {
    return computeError(e);
  }
}
