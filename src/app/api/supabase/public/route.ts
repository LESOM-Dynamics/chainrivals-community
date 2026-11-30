import { NextResponse } from "next/server";
import {
  getPublicSupabaseConfigSync,
  resolveSupabaseConfig,
  warmSupabaseConfig,
} from "@/lib/server/connectors/capabilities/supabaseConfig";
import { burstGuard } from "@/lib/server/rateLimit";

export const runtime = "nodejs";

/** Public URL + publishable key only (never service_role). Prefers Marketplace, else env. */
export async function GET(request: Request) {
  const limited = burstGuard(request, "supabase-public", 120);
  if (limited) return limited;

  warmSupabaseConfig();
  const resolved = await resolveSupabaseConfig();
  if (resolved) {
    return NextResponse.json({
      url: resolved.url,
      publishableKey: resolved.publishableKey,
      source: resolved.source,
    });
  }

  const sync = getPublicSupabaseConfigSync();
  if (!sync) {
    return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
  }
  return NextResponse.json(sync);
}
