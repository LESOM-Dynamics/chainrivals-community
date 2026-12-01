import { NextResponse } from "next/server";
import { burstGuard } from "@/lib/server/rateLimit";
import { identifyCaller, suspendedResponse } from "@/lib/server/usage";
import { addMonitor, listMonitors, validateMonitorInput } from "@/lib/server/monitors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Contracts the signed-in user monitors, with their recent matching alerts and the plan limit. */
export async function GET(request: Request) {
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in to monitor contracts." }, { status: 401 });
  try {
    const monitors = await listMonitors(caller.userId);
    return NextResponse.json({ monitors, limit: caller.limits.monitors, tier: caller.tier });
  } catch (error: any) {
    console.error("List monitors failed", error);
    return NextResponse.json({ error: "Monitors are temporarily unavailable." }, { status: 503 });
  }
}

/** Body: { chain, address, label? }. Enforces the plan's monitored-contract limit. */
export async function POST(request: Request) {
  const limited = burstGuard(request, "monitors-add", 20);
  if (limited) return limited;
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in to monitor contracts." }, { status: 401 });
  if (caller.suspended) return suspendedResponse();
  const input = validateMonitorInput(await request.json().catch(() => ({})));
  if ("error" in input) return NextResponse.json({ error: input.error }, { status: 400 });
  const result = await addMonitor(caller.userId, caller.limits.monitors, input);
  if (result.ok === false) return NextResponse.json({ error: result.error, code: result.code, limitType: "monitor" }, { status: result.status });
  return NextResponse.json({ monitor: result.monitor }, { status: 201 });
}
