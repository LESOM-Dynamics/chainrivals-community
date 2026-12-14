import { NextResponse } from "next/server";
import { computeError, readJson, requireAgent } from "@/lib/server/compute/http";
import { applyOpResults } from "@/lib/server/compute/updates";
import type { OpResult } from "@/lib/server/compute/types";

export const runtime = "nodejs";

/** Results of sandbox steps the agent ran. */
export async function POST(request: Request) {
  const agent = await requireAgent(request);
  if (agent instanceof NextResponse) return agent;
  const body = await readJson<{ results?: OpResult[] }>(request);
  if (body instanceof NextResponse) return body;
  try {
    return NextResponse.json({ applied: await applyOpResults(agent, Array.isArray(body.results) ? body.results : []) });
  } catch (e) {
    return computeError(e);
  }
}
