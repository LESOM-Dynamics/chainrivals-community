import { NextResponse } from "next/server";
import { identifyCaller } from "@/lib/server/usage";
import { ensurePersonalOrg, userOrgRole } from "@/lib/server/connectors/orgs";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { authenticateAgent, ComputeError, type AgentRow } from "./store";

export interface ComputeCaller {
  userId: string;
  orgId: string;
  role: "owner" | "admin" | "member";
  isAdmin: boolean;
}

/**
 * Signed-in user and the org whose machines they act on: the `x-org-id` header when they belong
 * to that org, else the workspace they switched to (Investigator teams), else their personal one.
 */
export async function requireComputeCaller(request: Request): Promise<ComputeCaller | NextResponse> {
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  if (caller.suspended) return NextResponse.json({ error: "This account is suspended." }, { status: 403 });
  if (!getSupabaseAdmin()) return NextResponse.json({ error: "ChainRivals Compute needs the database (Supabase) to be configured." }, { status: 503 });
  const requested = (request.headers.get("x-org-id") || "").trim();
  let orgId: string | null = null;
  let role: ComputeCaller["role"] | null = null;
  if (requested) {
    role = await userOrgRole(caller.userId, requested);
    if (!role) return NextResponse.json({ error: "You are not a member of that workspace." }, { status: 403 });
    orgId = requested;
  } else {
    // The workspace the user switched to (team workspaces, Cloud), else their personal one.
    const { data: profile, error } = await getSupabaseAdmin()!.from("profiles").select("active_org_id").eq("id", caller.userId).maybeSingle();
    if (!error && profile?.active_org_id) {
      role = await userOrgRole(caller.userId, profile.active_org_id);
      if (role) orgId = profile.active_org_id;
    }
    if (!orgId) {
      orgId = await ensurePersonalOrg(caller.userId, caller.email);
      if (orgId) role = await userOrgRole(caller.userId, orgId);
    }
  }
  if (!orgId || !role) return NextResponse.json({ error: "Unable to resolve your workspace." }, { status: 503 });
  return { userId: caller.userId, orgId, role, isAdmin: role === "owner" || role === "admin" };
}

export async function requireAgent(request: Request): Promise<AgentRow | NextResponse> {
  if (!getSupabaseAdmin()) return NextResponse.json({ error: "Compute is not configured on this server." }, { status: 503 });
  const agent = await authenticateAgent(request);
  if (!agent) return NextResponse.json({ error: "Unknown or revoked machine token. Pair the machine again." }, { status: 401 });
  return agent;
}

export async function readJson<T>(request: Request): Promise<T | NextResponse> {
  try {
    return (await request.json()) as T;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
}

export function computeError(e: unknown): NextResponse {
  if (e instanceof ComputeError) return NextResponse.json({ error: e.message, ...e.extra }, { status: e.status });
  console.error("compute route error", e);
  return NextResponse.json({ error: "Compute request failed." }, { status: 500 });
}
