import { NextResponse } from "next/server";
import { identifyCaller } from "@/lib/server/usage";
import { activeOrgId } from "@/lib/server/connectors/orgs";
import { buildCatalog } from "@/lib/server/connectors/resolve";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { burstGuard } from "@/lib/server/rateLimit";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const limited = burstGuard(request, "connectors-catalog", 60);
  if (limited) return limited;

  const caller = await identifyCaller(request);
  if (!caller.userId) {
    // Public catalog without installation overlays
    const catalog = await buildCatalog(null);
    return NextResponse.json({
      signedIn: false,
      orgId: null,
      catalog: catalog.map((entry) => ({
        ...entry,
        installation: entry.installation?.usingEnvFallback ? entry.installation : null,
      })),
    });
  }

  const admin = getSupabaseAdmin();
  let email: string | null = null;
  if (admin) {
    const { data } = await admin.from("profiles").select("email").eq("id", caller.userId).maybeSingle();
    email = data?.email || null;
  }
  const orgId = await activeOrgId(caller.userId, email);
  const catalog = await buildCatalog(orgId);
  // Which workspace these installations belong to, so team members know what they are looking at.
  let workspace: { name: string; role: string | null; memberships: number } | null = null;
  if (admin && orgId) {
    const [{ data: org }, { data: memberships }] = await Promise.all([
      admin.from("organizations").select("name").eq("id", orgId).maybeSingle(),
      admin.from("organization_members").select("org_id, role").eq("user_id", caller.userId),
    ]);
    const rows = (memberships || []) as Array<{ org_id: string; role: string }>;
    workspace = { name: (org as { name?: string } | null)?.name || "Workspace", role: rows.find((m) => m.org_id === orgId)?.role ?? null, memberships: rows.length };
  }
  return NextResponse.json({ signedIn: true, orgId, workspace, catalog });
}
