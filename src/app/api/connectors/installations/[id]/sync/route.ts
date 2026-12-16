import { NextResponse } from "next/server";
import { identifyCaller } from "@/lib/server/usage";
import { isOrgAdmin, userOrgRole } from "@/lib/server/connectors/orgs";
import { getInstallation } from "@/lib/server/connectors/resolve";
import { recentVantaSyncs, syncVantaInstallation } from "@/lib/server/compliance/vantaSync";
import { burstGuard } from "@/lib/server/rateLimit";

export const runtime = "nodejs";
export const maxDuration = 60;

async function load(request: Request, id: string, adminOnly: boolean) {
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const installation = await getInstallation(id);
  if (!installation || installation.scope !== "org" || !installation.org_id) return NextResponse.json({ error: "Not found." }, { status: 404 });
  if (installation.provider_id !== "vanta") return NextResponse.json({ error: "This connector does not sync." }, { status: 400 });
  const allowed = adminOnly ? await isOrgAdmin(caller.userId, installation.org_id) : !!(await userOrgRole(caller.userId, installation.org_id));
  if (!allowed) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  return installation;
}

/** Recent syncs of a compliance connector (Vanta). */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const installation = await load(request, id, false);
  if (installation instanceof NextResponse) return installation;
  return NextResponse.json({ syncs: await recentVantaSyncs(installation.id, 10) });
}

/**
 * Sync now (workspace admins).
 * Body (optional): { "confirmDrop": true } sends a list that removes many records from Vanta;
 * { "clear": true, "confirm": "remove" } removes everything ChainRivals sent, for example before disconnecting.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const limited = burstGuard(request, "connectors-sync", 6);
  if (limited) return limited;
  const { id } = await context.params;
  const installation = await load(request, id, true);
  if (installation instanceof NextResponse) return installation;
  const body = (await request.json().catch(() => ({}))) as { confirmDrop?: unknown; clear?: unknown; confirm?: unknown };
  if (body.clear === true && body.confirm !== "remove") {
    return NextResponse.json({ error: 'Removing records from Vanta needs { "clear": true, "confirm": "remove" }.' }, { status: 400 });
  }
  const result = await syncVantaInstallation(installation.id, "manual", { confirmDrop: body.confirmDrop === true, clear: body.clear === true });
  return NextResponse.json(result, { status: result.ok ? 200 : result.parts.some((p) => p.status === "synced") ? 207 : 400 });
}
