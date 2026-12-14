import { NextResponse } from "next/server";
import { burstGuard } from "@/lib/server/rateLimit";
import { computeError, readJson, requireComputeCaller } from "@/lib/server/compute/http";
import { createPairing } from "@/lib/server/compute/store";
import { agentDownloads } from "@/lib/server/compute/downloads";

export const runtime = "nodejs";

/** One-time code to pair a machine: `chainrivals-agent pair <code>` (expires in 15 minutes). */
export async function POST(request: Request) {
  const limited = burstGuard(request, "compute-pair", 10);
  if (limited) return limited;
  const caller = await requireComputeCaller(request);
  if (caller instanceof NextResponse) return caller;
  if (!caller.isAdmin) return NextResponse.json({ error: "Only workspace owners and admins can pair machines." }, { status: 403 });
  const body = await readJson<{ kind?: "desktop" | "server" }>(request);
  if (body instanceof NextResponse) return body;
  try {
    const { code, expiresAt } = await createPairing({ orgId: caller.orgId, userId: caller.userId, kind: body.kind === "server" ? "server" : "desktop" });
    const server = agentDownloads().serverUrl || new URL(request.url).origin;
    return NextResponse.json({
      code,
      expiresAt,
      server,
      commands: {
        pair: `chainrivals-agent pair ${code} --server ${server}`,
        unix: `curl -fsSL ${server}/install-agent.sh | sh -s -- ${code}`,
        windows: `& ([scriptblock]::Create((irm ${server}/install-agent.ps1))) ${code}`,
      },
    });
  } catch (e) {
    return computeError(e);
  }
}
