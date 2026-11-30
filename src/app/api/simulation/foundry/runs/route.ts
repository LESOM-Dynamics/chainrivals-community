import { NextResponse } from "next/server";
import { identifyCaller } from "@/lib/server/usage";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

export const runtime = "nodejs";

/** Recent sandbox runs for the signed-in user (evidence log). */
export async function GET(request: Request) {
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ runs: [] });
  const { data, error } = await admin
    .from("sandbox_runs")
    .select("id, provider_id, template, chain_id, fork_block, target, outcome, evidence_hash, created_at")
    .eq("user_id", caller.userId)
    .order("created_at", { ascending: false })
    .limit(25);
  if (error) return NextResponse.json({ runs: [], error: error.message });
  return NextResponse.json({ runs: data || [] });
}
