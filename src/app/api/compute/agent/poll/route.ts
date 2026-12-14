import { NextResponse } from "next/server";
import { computeError, readJson, requireAgent } from "@/lib/server/compute/http";
import { handleAgentPoll } from "@/lib/server/compute/poll";
import type { AgentPollRequest } from "@/lib/server/compute/types";

export const runtime = "nodejs";
export const maxDuration = 30;

/** Agent long-poll: heartbeat in, sandbox steps / new jobs / cancellations out (waits up to 20 s). */
export async function POST(request: Request) {
  const agent = await requireAgent(request);
  if (agent instanceof NextResponse) return agent;
  const body = await readJson<AgentPollRequest>(request);
  if (body instanceof NextResponse) return body;
  try {
    return NextResponse.json(await handleAgentPoll(agent, body, { signal: request.signal }), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return computeError(e);
  }
}
