import { NextResponse } from "next/server";
import { identifyCaller } from "@/lib/server/usage";
import { ensurePersonalOrg, canManageSystemConnectors, isOrgAdmin } from "@/lib/server/connectors/orgs";
import { createInstallation } from "@/lib/server/connectors/installations";
import { listInstallations } from "@/lib/server/connectors/resolve";
import { getConnector } from "@/lib/server/connectors/registry";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { burstGuard } from "@/lib/server/rateLimit";
import type { ModuleId } from "@/lib/server/connectors/types";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const limited = burstGuard(request, "connectors-install", 60);
  if (limited) return limited;
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const admin = getSupabaseAdmin();
  const { data: profile } = admin
    ? await admin.from("profiles").select("email").eq("id", caller.userId).maybeSingle()
    : { data: null };
  const orgId = await ensurePersonalOrg(caller.userId, profile?.email);
  const installations = await listInstallations({ orgId, includeSystem: true });
  return NextResponse.json({
    orgId,
    installations: installations.map((row) => ({
      id: row.id,
      providerId: row.provider_id,
      scope: row.scope,
      status: row.status,
      health: row.health,
      lastError: row.last_error,
      config: row.config,
      updatedAt: row.updated_at,
    })),
  });
}

export async function POST(request: Request) {
  const limited = burstGuard(request, "connectors-install-write", 20);
  if (limited) return limited;
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in required." }, { status: 401 });

  let body: {
    providerId?: string;
    credentials?: Record<string, string>;
    config?: Record<string, unknown>;
    grants?: Array<{ moduleId: ModuleId; capabilities: string[] }>;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (!body.providerId || !body.credentials) {
    return NextResponse.json({ error: "providerId and credentials are required." }, { status: 400 });
  }

  const adapter = getConnector(body.providerId);
  if (!adapter) return NextResponse.json({ error: "Unknown connector." }, { status: 404 });

  const admin = getSupabaseAdmin();
  const { data: profile } = admin
    ? await admin.from("profiles").select("email").eq("id", caller.userId).maybeSingle()
    : { data: null };
  const orgId = await ensurePersonalOrg(caller.userId, profile?.email);
  if (!orgId) return NextResponse.json({ error: "Unable to resolve organization." }, { status: 503 });

  const scope = adapter.manifest.scope === "system" ? "system" : "org";
  if (scope === "system") {
    if (!(await canManageSystemConnectors(caller.userId))) {
      return NextResponse.json({ error: "Only workspace owners can connect system connectors." }, { status: 403 });
    }
  } else if (!(await isOrgAdmin(caller.userId, orgId))) {
    return NextResponse.json({ error: "Only org admins can install connectors." }, { status: 403 });
  }

  const result = await createInstallation({
    providerId: body.providerId,
    scope,
    orgId: scope === "org" ? orgId : null,
    userId: caller.userId,
    credentials: body.credentials,
    config: body.config,
    grants: body.grants,
  });
  if (result.ok === false) {
    return NextResponse.json({ error: result.error }, { status: result.status || 400 });
  }
  return NextResponse.json({
    installation: {
      id: result.installation.id,
      providerId: result.installation.provider_id,
      status: result.installation.status,
      health: result.installation.health,
      lastError: result.installation.last_error,
    },
  });
}
