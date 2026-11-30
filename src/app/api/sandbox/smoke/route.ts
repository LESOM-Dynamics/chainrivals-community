import { NextResponse } from "next/server";
import { burstGuard } from "@/lib/server/rateLimit";
import { identifyCaller } from "@/lib/server/usage";
import { ensurePersonalOrg } from "@/lib/server/connectors/orgs";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { resolveSandbox, runSandboxSmokeTest } from "@/lib/server/sandbox";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Live check of a connected sandbox provider (no chain access needed). */
export async function POST(request: Request) {
  const limited = burstGuard(request, "sandbox-smoke", 2);
  if (limited) return limited;
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in to test sandbox providers." }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const moduleId = body?.moduleId === "investigator" ? "investigator" : "watchtower";
  const admin = getSupabaseAdmin();
  const { data: profile } = admin ? await admin.from("profiles").select("email").eq("id", caller.userId).maybeSingle() : { data: null };
  const orgId = await ensurePersonalOrg(caller.userId, profile?.email);

  const sandbox = await resolveSandbox({ moduleId, orgId, providerId: typeof body?.providerId === "string" ? body.providerId : undefined });
  if (!sandbox) return NextResponse.json({ error: "No sandbox provider connected for this module.", code: "connector_required" }, { status: 400 });

  const result = await runSandboxSmokeTest(sandbox.provider, { poolKey: orgId || caller.userId });
  return NextResponse.json({ ...result, source: sandbox.source });
}
