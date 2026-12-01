import { NextResponse } from "next/server";
import { burstGuard } from "@/lib/server/rateLimit";
import { identifyCaller, metered, suspendedResponse } from "@/lib/server/usage";
import { ensurePersonalOrg } from "@/lib/server/connectors/orgs";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import {
  ATTACKER_ADDRESS,
  FOUNDRY_DISCLAIMER,
  FOUNDRY_TEMPLATES,
  FoundryRunInput,
  listAvailableSandboxes,
  resolveSandbox,
  runFoundryHarness,
} from "@/lib/server/sandbox";

export const runtime = "nodejs";
// Toolchain setup + forge test inside a remote sandbox. Vercel Pro/Enterprise allow up to 300s+.
export const maxDuration = 300;

async function orgFor(userId: string) {
  const admin = getSupabaseAdmin();
  const { data: profile } = admin ? await admin.from("profiles").select("email").eq("id", userId).maybeSingle() : { data: null };
  return ensurePersonalOrg(userId, profile?.email);
}

/** Which sandbox providers are usable + available PoC templates. */
export async function GET(request: Request) {
  const caller = await identifyCaller(request);
  const url = new URL(request.url);
  const moduleId = url.searchParams.get("module") === "investigator" ? "investigator" : "watchtower";
  const orgId = caller.userId ? await orgFor(caller.userId) : null;
  const providers = await listAvailableSandboxes(moduleId, orgId);
  return NextResponse.json({
    configured: providers.length > 0,
    providers,
    templates: FOUNDRY_TEMPLATES,
    attacker: ATTACKER_ADDRESS,
    disclaimer: FOUNDRY_DISCLAIMER,
    signedIn: Boolean(caller.userId),
  });
}

/** Run a Foundry PoC in an isolated sandbox against a fork. */
export async function POST(request: Request) {
  const limited = burstGuard(request, "sandbox-foundry", 3);
  if (limited) return limited;

  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in to run sandboxed PoCs." }, { status: 401 });
  if (caller.suspended) return suspendedResponse();

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const parsed = FoundryRunInput.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues.map((i) => i.message).join("; ") }, { status: 400 });
  }
  const input = parsed.data;

  const orgId = await orgFor(caller.userId);
  const sandbox = await resolveSandbox({ moduleId: input.moduleId, orgId, providerId: input.providerId });
  if (!sandbox) {
    return NextResponse.json(
      {
        error: "No sandbox provider is connected for this module. Connect Vercel Sandbox, E2B, Daytona, Locci Box, Railway or a self-hosted ChainRivals Runner in Connectors.",
        code: "connector_required",
        category: "sandbox",
      },
      { status: 400 },
    );
  }

  // Sandbox runs have their own monthly quota per plan (see src/lib/pricing.ts).
  return metered(request, "sandbox_run", async () => {
    const result = await runFoundryHarness(input, sandbox, { userId: caller.userId, orgId });
    return NextResponse.json(result, { status: result.outcome === "error" && !result.tests.length ? 422 : 200 });
  });
}
