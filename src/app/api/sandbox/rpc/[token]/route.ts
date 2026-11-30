import { NextResponse } from "next/server";
import { relayRpc } from "@/lib/server/sandbox/rpcRelay";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Read-only JSON-RPC relay used by sandboxes (token-scoped to one run + chain). */
export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  const out = await relayRpc(token, await request.text());
  return NextResponse.json(out.body, { status: out.status, headers: { "Cache-Control": "no-store" } });
}
