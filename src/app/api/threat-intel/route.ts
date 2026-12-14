import { NextRequest, NextResponse } from "next/server";
import { byokSource, type ThreatSourceConfig } from "@/lib/server/threatIntel";
import { collectThreatIntelViaConnectors } from "@/lib/server/connectors/capabilities/threatIntel";
import { identifyCaller } from "@/lib/server/usage";
import { ensurePersonalOrg } from "@/lib/server/connectors/orgs";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { burstGuard } from "@/lib/server/rateLimit";
import { networkFeed } from "@edition/intel";
import type { ThreatIntelResult } from "@/lib/server/threatIntel";

/** Add the ChainRivals network feed (Cloud plan, or a linked self-hosted install) to the result. */
async function withNetworkFeed(orgId: string | null, result: ThreatIntelResult): Promise<ThreatIntelResult> {
  const feed = await networkFeed(orgId).catch(() => null);
  if (!feed) return result;
  const seen = new Set(result.alerts.map((a) => `${a.tx || a.id}:${a.addr}`));
  const extra = feed.alerts.filter((a) => !seen.has(`${a.tx || a.id}:${a.addr}`));
  return {
    configured: result.configured || feed.health.status === "live",
    alerts: [...result.alerts, ...extra].sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts)).slice(0, 250),
    sources: [...result.sources, feed.health],
  };
}

export const runtime = "nodejs";
export const maxDuration = 60;

async function orgForRequest(request: NextRequest) {
  const caller = await identifyCaller(request);
  if (!caller.userId) return null;
  const admin = getSupabaseAdmin();
  const { data: profile } = admin
    ? await admin.from("profiles").select("email").eq("id", caller.userId).maybeSingle()
    : { data: null };
  return ensurePersonalOrg(caller.userId, profile?.email);
}

export async function GET(request: NextRequest) {
  const limited = burstGuard(request, "threat-intel", 30);
  if (limited) return limited;
  const orgId = await orgForRequest(request);
  const result = await collectThreatIntelViaConnectors({ orgId, moduleId: "threat_monitor" });
  return NextResponse.json(await withNetworkFeed(orgId, result));
}

export async function POST(request: NextRequest) {
  const limited = burstGuard(request, "threat-intel", 30);
  if (limited) return limited;
  let payload: { sources?: unknown };
  try { payload = await request.json(); } catch { return NextResponse.json({ error: "Invalid BYOK request." }, { status: 400 }); }
  if (!Array.isArray(payload.sources) || payload.sources.length === 0 || payload.sources.length > 8) {
    return NextResponse.json({ error: "Provide between one and eight BYOK sources." }, { status: 400 });
  }
  const sources = payload.sources.map(byokSource).filter((source): source is ThreatSourceConfig => source !== null);
  if (sources.length !== payload.sources.length) {
    return NextResponse.json({ error: "Each BYOK source must use HTTPS and a trusted provider host. Ask the deployment operator to add a provider domain to THREAT_INTEL_BYOK_ALLOWED_HOSTS." }, { status: 400 });
  }
  const orgId = await orgForRequest(request);
  const result = await collectThreatIntelViaConnectors({ orgId, moduleId: "threat_monitor", byokSources: sources });
  return NextResponse.json(result);
}
