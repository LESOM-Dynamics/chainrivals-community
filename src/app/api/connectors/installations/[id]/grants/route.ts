import { NextResponse } from "next/server";
import { identifyCaller } from "@/lib/server/usage";
import { canManageSystemConnectors, isOrgAdmin } from "@/lib/server/connectors/orgs";
import { getInstallation } from "@/lib/server/connectors/resolve";
import { listGrants, setGrants } from "@/lib/server/connectors/grants";
import { getConnector } from "@/lib/server/connectors/registry";
import { burstGuard } from "@/lib/server/rateLimit";
import type { ModuleId } from "@/lib/server/connectors/types";

export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const limited = burstGuard(request, "connectors-grants", 60);
  if (limited) return limited;
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const { id } = await context.params;
  const installation = await getInstallation(id);
  if (!installation) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return NextResponse.json({ grants: await listGrants(id) });
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const limited = burstGuard(request, "connectors-grants-write", 20);
  if (limited) return limited;
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const { id } = await context.params;
  const installation = await getInstallation(id);
  if (!installation) return NextResponse.json({ error: "Not found." }, { status: 404 });
  if (installation.scope === "system") {
    if (!(await canManageSystemConnectors(caller.userId))) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }
  } else if (installation.org_id && !(await isOrgAdmin(caller.userId, installation.org_id))) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  let body: { grants?: Array<{ moduleId: ModuleId; capabilities: string[] }> };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (!Array.isArray(body.grants)) {
    return NextResponse.json({ error: "grants array is required." }, { status: 400 });
  }

  const adapter = getConnector(installation.provider_id);
  const allowedCaps = new Set(adapter?.manifest.capabilities.map((c) => c.id) || []);
  const allowedModules = new Set(adapter?.manifest.compatibleModules || []);
  for (const grant of body.grants) {
    if (!allowedModules.has(grant.moduleId)) {
      return NextResponse.json({ error: `Module ${grant.moduleId} is not compatible with this connector.` }, { status: 400 });
    }
    for (const cap of grant.capabilities) {
      if (cap !== "*" && !allowedCaps.has(cap)) {
        return NextResponse.json({ error: `Unknown capability ${cap}.` }, { status: 400 });
      }
    }
  }

  const result = await setGrants(id, body.grants);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 500 });
  return NextResponse.json({ grants: await listGrants(id) });
}
