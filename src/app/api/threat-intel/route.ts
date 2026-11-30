import { NextRequest, NextResponse } from "next/server";
import { byokSource, type ThreatSourceConfig } from "@/lib/server/threatIntel";
import { collectThreatIntelViaConnectors } from "@/lib/server/connectors/capabilities/threatIntel";
import { identifyCaller } from "@/lib/server/usage";
import { ensurePersonalOrg } from "@/lib/server/connectors/orgs";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { burstGuard } from "@/lib/server/rateLimit";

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
  return NextResponse.json(result);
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
