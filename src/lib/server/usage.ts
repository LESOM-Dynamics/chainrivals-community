import { NextResponse } from "next/server";
import { isTier, limitsFor, type PlanLimits, type QuotaOverrides, type Tier } from "@/lib/pricing";
import { getSupabaseAdmin } from "./supabaseAdmin";
import { hashedClientKey } from "./rateLimit";
import { isPlatformAdmin } from "./platformAdmin";

export type UsageKind = "scan" | "ai_analysis" | "web_research" | "sandbox_run";
export type { Tier } from "@/lib/pricing";

export interface Caller {
  userId: string | null;
  anonKey: string;
  tier: Tier;
  /** Effective monthly limits: plan limits plus any admin overrides. */
  limits: PlanLimits;
  email?: string | null;
  suspended?: boolean;
  platformAdmin?: boolean;
}

export interface UsageSnapshot {
  tier: Tier;
  signedIn: boolean;
  scans: number;
  ai: number;
  research: number;
  sandboxRuns: number;
  monitors: number;
  limits: PlanLimits;
  suspended: boolean;
  platformAdmin: boolean;
}

type Counters = { month: string; scans: number; ai: number; research: number; sandbox: number };
const memory = new Map<string, Counters>();

const FIELD: Record<UsageKind, keyof Omit<Counters, "month">> = {
  scan: "scans",
  ai_analysis: "ai",
  web_research: "research",
  sandbox_run: "sandbox",
};

function monthKey(now = new Date()) {
  return now.toISOString().slice(0, 7);
}

function monthStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

export function limitFor(caller: Pick<Caller, "limits">, kind: UsageKind) {
  if (kind === "scan") return caller.limits.scans;
  if (kind === "web_research") return caller.limits.webResearch;
  if (kind === "sandbox_run") return caller.limits.sandboxRuns;
  return caller.limits.aiAnalyses;
}

function anonymous(anonKey: string): Caller {
  return { userId: null, anonKey, tier: "free", limits: limitsFor("free") };
}

export async function identifyCaller(request: Request): Promise<Caller> {
  const anonKey = hashedClientKey(request);
  const admin = getSupabaseAdmin();
  const header = request.headers.get("authorization") || "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!admin || !token) return anonymous(anonKey);

  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) return anonymous(anonKey);
  const full = await admin
    .from("profiles")
    .select("tier, suspended_at, quota_overrides, platform_role")
    .eq("id", data.user.id)
    .maybeSingle();
  // Database not migrated to 20261201000000 yet: fall back so paying users keep their plan.
  const profile: Record<string, any> | null = full.error
    ? (await admin.from("profiles").select("tier").eq("id", data.user.id).maybeSingle()).data
    : full.data;
  const tier: Tier = isTier(profile?.tier) ? profile!.tier : "free";
  return {
    userId: data.user.id,
    anonKey,
    tier,
    limits: limitsFor(tier, (profile?.quota_overrides as QuotaOverrides | null) ?? null),
    email: data.user.email ?? null,
    suspended: Boolean(profile?.suspended_at),
    platformAdmin: isPlatformAdmin({ role: profile?.platform_role, email: data.user.email }),
  };
}

function memoryRecord(caller: Caller) {
  const key = caller.userId ?? `anon:${caller.anonKey}`;
  const month = monthKey();
  let entry = memory.get(key);
  if (!entry || entry.month !== month) {
    entry = { month, scans: 0, ai: 0, research: 0, sandbox: 0 };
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

/** Number of contracts the signed-in caller is monitoring (0 when signed out or no database). */
export async function countMonitors(userId: string | null): Promise<number> {
  const admin = getSupabaseAdmin();
  if (!admin || !userId) return 0;
  const { count, error } = await admin.from("monitored_contracts").select("id", { count: "exact", head: true }).eq("user_id", userId);
  if (error) return 0;
  return count ?? 0;
}

export async function getUsage(caller: Caller): Promise<UsageSnapshot> {
  const base = {
    tier: caller.tier,
    signedIn: Boolean(caller.userId),
    limits: caller.limits,
    suspended: Boolean(caller.suspended),
    platformAdmin: Boolean(caller.platformAdmin),
  };
  if (!getSupabaseAdmin()) {
    const entry = memoryRecord(caller);
    return { ...base, scans: entry.scans, ai: entry.ai, research: entry.research, sandboxRuns: entry.sandbox, monitors: 0 };
  }
  const [scans, ai, research, sandboxRuns, monitors] = await Promise.all([
    countDb(caller, "scan"),
    countDb(caller, "ai_analysis"),
    countDb(caller, "web_research"),
    countDb(caller, "sandbox_run"),
    countMonitors(caller.userId),
  ]);
  return { ...base, scans, ai, research, sandboxRuns, monitors };
}

export interface UsageGrant {
  refund: () => Promise<void>;
}

/** Records one unit of `kind` if the caller is under quota; returns null when over quota. */
export async function consumeUsage(caller: Caller, kind: UsageKind): Promise<UsageGrant | null> {
  const limit = limitFor(caller, kind);
  const admin = getSupabaseAdmin();

  if (!admin) {
    const entry = memoryRecord(caller);
    const field = FIELD[kind];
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

const KIND_LABEL: Record<UsageKind, string> = {
  scan: "scan",
  ai_analysis: "AI analysis",
  web_research: "web research",
  sandbox_run: "sandbox run",
};

export function usageLimitResponse(caller: Caller, kind: UsageKind) {
  const label = KIND_LABEL[kind];
  const hint = !caller.userId
    ? "Sign in or upgrade for higher limits."
    : caller.tier === "free"
      ? "Upgrade to Pro or Protocol for higher limits."
      : caller.tier === "pro"
        ? "Your quota resets next month, or upgrade to Protocol."
        : "Your quota resets next month.";
  const limitType = kind === "scan" ? "scan" : kind === "web_research" ? "web_research" : kind === "sandbox_run" ? "sandbox_run" : "ai";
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
    if (caller.suspended) return suspendedResponse();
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

export function suspendedResponse() {
  return NextResponse.json(
    { error: "This account is suspended. Contact support if you think this is a mistake.", code: "account_suspended" },
    { status: 403 },
  );
}

export function resetMemoryUsage() {
  memory.clear();
}
