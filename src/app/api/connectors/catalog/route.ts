import { NextResponse } from "next/server";
import { identifyCaller } from "@/lib/server/usage";
import { ensurePersonalOrg } from "@/lib/server/connectors/orgs";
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
  const orgId = await ensurePersonalOrg(caller.userId, email);
  const catalog = await buildCatalog(orgId);
  return NextResponse.json({ signedIn: true, orgId, catalog });
}
