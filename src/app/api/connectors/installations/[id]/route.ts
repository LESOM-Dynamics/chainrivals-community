import { NextResponse } from "next/server";
import { identifyCaller } from "@/lib/server/usage";
import { canManageSystemConnectors, isOrgAdmin } from "@/lib/server/connectors/orgs";
import { deleteInstallation, updateInstallation } from "@/lib/server/connectors/installations";
import { getInstallation } from "@/lib/server/connectors/resolve";
import { listGrants } from "@/lib/server/connectors/grants";
import { burstGuard } from "@/lib/server/rateLimit";

export const runtime = "nodejs";

async function authorize(userId: string, installationId: string) {
  const installation = await getInstallation(installationId);
  if (!installation) return { error: NextResponse.json({ error: "Not found." }, { status: 404 }) };
  if (installation.scope === "system") {
    if (!(await canManageSystemConnectors(userId))) {
      return { error: NextResponse.json({ error: "Forbidden." }, { status: 403 }) };
    }
  } else if (installation.org_id && !(await isOrgAdmin(userId, installation.org_id))) {
    return { error: NextResponse.json({ error: "Forbidden." }, { status: 403 }) };
  }
  return { installation };
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const limited = burstGuard(request, "connectors-install-get", 60);
  if (limited) return limited;
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const { id } = await context.params;
  const auth = await authorize(caller.userId, id);
  if ("error" in auth && auth.error) return auth.error;
  const grants = await listGrants(id);
  return NextResponse.json({
    installation: {
      id: auth.installation!.id,
      providerId: auth.installation!.provider_id,
      scope: auth.installation!.scope,
      status: auth.installation!.status,
      health: auth.installation!.health,
      lastError: auth.installation!.last_error,
      config: auth.installation!.config,
      grants,
    },
  });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const limited = burstGuard(request, "connectors-install-patch", 20);
  if (limited) return limited;
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const { id } = await context.params;
  const auth = await authorize(caller.userId, id);
  if ("error" in auth && auth.error) return auth.error;

  let body: { credentials?: Record<string, string>; config?: Record<string, unknown>; status?: "connected" | "disabled" | "error" };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const result = await updateInstallation(id, body);
  if (result.ok === false) {
    return NextResponse.json({ error: result.error }, { status: result.status || 400 });
  }
  return NextResponse.json({
    installation: {
      id: result.installation.id,
      status: result.installation.status,
      health: result.installation.health,
      lastError: result.installation.last_error,
    },
  });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const limited = burstGuard(request, "connectors-install-delete", 20);
  if (limited) return limited;
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const { id } = await context.params;
  const auth = await authorize(caller.userId, id);
  if ("error" in auth && auth.error) return auth.error;
  const result = await deleteInstallation(id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 500 });
  return NextResponse.json({ ok: true });
}
