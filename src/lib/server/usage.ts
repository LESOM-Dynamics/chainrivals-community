import { NextResponse } from "next/server";
import { USAGE_LIMITS } from "@/lib/constants";
import { getSupabaseAdmin } from "./supabaseAdmin";
import { hashedClientKey } from "./rateLimit";

export type UsageKind = "scan" | "ai_analysis" | "web_research";
export type Tier = "free" | "pro";

export interface Caller {
  userId: string | null;
  anonKey: string;
  tier: Tier;
}

export interface UsageSnapshot {
  tier: Tier;
  signedIn: boolean;
  scans: number;
  ai: number;
  research: number;
  limits: { scans: number; aiAnalyses: number; webResearch: number };
}

const memory = new Map<string, { month: string; scans: number; ai: number; research: number }>();

function monthKey(now = new Date()) {
  return now.toISOString().slice(0, 7);
}

function monthStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

export function limitFor(tier: Tier, kind: UsageKind) {
  if (kind === "scan") return USAGE_LIMITS[tier].scans;
  if (kind === "web_research") return USAGE_LIMITS[tier].webResearch;
  return USAGE_LIMITS[tier].aiAnalyses;
}

export async function identifyCaller(request: Request): Promise<Caller> {
  const anonKey = hashedClientKey(request);
  const admin = getSupabaseAdmin();
  const header = request.headers.get("authorization") || "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!admin || !token) return { userId: null, anonKey, tier: "free" };

  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) return { userId: null, anonKey, tier: "free" };
  const { data: profile } = await admin.from("profiles").select("tier").eq("id", data.user.id).maybeSingle();
  return { userId: data.user.id, anonKey, tier: profile?.tier === "pro" ? "pro" : "free" };
}

function memoryRecord(caller: Caller) {
  const key = caller.userId ?? `anon:${caller.anonKey}`;
  const month = monthKey();
  let entry = memory.get(key);
  if (!entry || entry.month !== month) {
    entry = { month, scans: 0, ai: 0, research: 0 };
    memory.set(key, entry);
  }
  return entry;
}

async function countDb(caller: Caller, kind: UsageKind): Promise<number> {
  const admin = getSupabaseAdmin()!;
  const query = caller.userId
    ? admin.from("usage").select("id", { count: "exact", head: true }).eq("user_id", caller.userId)
    : admin.from("anon_usage").select("id", { count: "exact", head: true }).eq("anon_key", caller.anonKey);
  const { count, error } = await query.eq("event_type", kind).gte("created_at", monthStart());
  if (error) throw new Error(`Usage lookup failed: ${error.message}`);
  return count ?? 0;
}

export async function getUsage(caller: Caller): Promise<UsageSnapshot> {
  const base = { tier: caller.tier, signedIn: Boolean(caller.userId), limits: USAGE_LIMITS[caller.tier] };
  if (!getSupabaseAdmin()) {
    const entry = memoryRecord(caller);
    return { ...base, scans: entry.scans, ai: entry.ai, research: entry.research };
  }
  const [scans, ai, research] = await Promise.all([
    countDb(caller, "scan"),
    countDb(caller, "ai_analysis"),
    countDb(caller, "web_research"),
  ]);
  return { ...base, scans, ai, research };
}

export interface UsageGrant {
  refund: () => Promise<void>;
}

/** Records one unit of `kind` if the caller is under quota; returns null when over quota. */
export async function consumeUsage(caller: Caller, kind: UsageKind): Promise<UsageGrant | null> {
  const limit = limitFor(caller.tier, kind);
  const admin = getSupabaseAdmin();

  if (!admin) {
    const entry = memoryRecord(caller);
    const field = kind === "scan" ? "scans" : kind === "web_research" ? "research" : "ai";
    if (entry[field] >= limit) return null;
    entry[field] += 1;
    return { refund: async () => { entry[field] = Math.max(0, entry[field] - 1); } };
  }

  if ((await countDb(caller, kind)) >= limit) return null;
  const table = caller.userId ? "usage" : "anon_usage";
  const row: Record<string, string> = caller.userId
    ? { user_id: caller.userId, event_type: kind }
    : { anon_key: caller.anonKey, event_type: kind };
  const { data, error } = await admin.from(table).insert(row).select("id").single();
  if (error) throw new Error(`Usage recording failed: ${error.message}`);
  return {
    refund: async () => {
      await admin.from(table).delete().eq("id", data.id);
    },
  };
}

export function usageLimitResponse(caller: Caller, kind: UsageKind) {
  const label = kind === "scan" ? "scan" : kind === "web_research" ? "web research" : "AI analysis";
  const hint = caller.userId ? (caller.tier === "pro" ? "Your Pro quota resets next month." : "Upgrade to Pro for higher limits.") : "Sign in or upgrade to Pro for higher limits.";
  const limitType = kind === "scan" ? "scan" : kind === "web_research" ? "web_research" : "ai";
  return NextResponse.json(
    { error: `Monthly ${label} limit reached. ${hint}`, code: "usage_limit", limitType },
    { status: 429 },
  );
}

/**
 * Runs `work` only if the caller has quota left; refunds the unit when `work` throws
 * or returns a non-2xx response so failed provider calls do not burn a user's quota.
 */
export async function metered(request: Request, kind: UsageKind, work: (caller: Caller) => Promise<NextResponse>): Promise<NextResponse> {
  let caller: Caller;
  let grant: UsageGrant | null;
  try {
    caller = await identifyCaller(request);
    grant = await consumeUsage(caller, kind);
  } catch (error: any) {
    console.error("Usage metering failed", error);
    return NextResponse.json({ error: "Usage metering is temporarily unavailable." }, { status: 503 });
  }
  if (!grant) return usageLimitResponse(caller, kind);
  try {
    const response = await work(caller);
    if (response.status >= 400) await grant.refund().catch(() => {});
    return response;
  } catch (error) {
    await grant.refund().catch(() => {});
    throw error;
  }
}

export function resetMemoryUsage() {
  memory.clear();
}
