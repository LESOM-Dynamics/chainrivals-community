import { useCallback, useEffect, useState } from "react";
import { PLANS, isPaidTier, type PlanLimits, type Tier } from "@/lib/pricing";
import { authFetch } from "@/lib/authFetch";
import { supabase } from "@/integrations/supabase/client";

const USAGE_EVENT = "chainrivals:usage-changed";

interface UsageState {
  tier: Tier;
  scans: number;
  ai: number;
  research: number;
  sandboxRuns: number;
  monitors: number;
  limits: PlanLimits;
  billingEnabled: boolean;
  suspended: boolean;
  platformAdmin: boolean;
}

const INITIAL: UsageState = {
  tier: "free",
  scans: 0,
  ai: 0,
  research: 0,
  sandboxRuns: 0,
  monitors: 0,
  limits: PLANS.free.limits,
  billingEnabled: false,
  suspended: false,
  platformAdmin: false,
};

let shared: UsageState = INITIAL;
let inflight: Promise<void> | null = null;
const listeners = new Set<(s: UsageState) => void>();

function loadUsage(): Promise<void> {
  if (inflight) return inflight;
  inflight = authFetch("/api/usage")
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (!data || data.error) return;
      shared = {
        tier: data.tier,
        scans: data.scans ?? 0,
        ai: data.ai ?? 0,
        research: data.research ?? 0,
        sandboxRuns: data.sandboxRuns ?? 0,
        monitors: data.monitors ?? 0,
        limits: { ...PLANS.free.limits, ...data.limits },
        billingEnabled: Boolean(data.billingEnabled),
        suspended: Boolean(data.suspended),
        platformAdmin: Boolean(data.platformAdmin),
      };
      listeners.forEach((l) => l(shared));
    })
    .catch(() => {})
    .finally(() => { inflight = null; });
  return inflight;
}

/** Server-metered monthly usage. The server enforces limits; this hook only mirrors them for the UI. */
export function useUsage() {
  const [state, setState] = useState<UsageState>(shared);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    await loadUsage();
    setLoading(false);
  }, []);

  useEffect(() => {
    listeners.add(setState);
    refresh();
    const onChange = () => { loadUsage(); };
    window.addEventListener(USAGE_EVENT, onChange);
    const sub = supabase?.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") loadUsage();
    });
    return () => {
      listeners.delete(setState);
      window.removeEventListener(USAGE_EVENT, onChange);
      sub?.data.subscription.unsubscribe();
    };
  }, [refresh]);

  const recordScan = useCallback(async () => { await loadUsage(); }, []);
  const recordAiAnalysis = useCallback(async () => { await loadUsage(); }, []);

  return {
    scanCount: state.scans,
    aiCount: state.ai,
    scanLimit: state.limits.scans,
    aiLimit: state.limits.aiAnalyses,
    tier: state.tier,
    planName: PLANS[state.tier]?.name ?? "Free",
    /** True on any paid plan (Pro, Protocol, Enterprise). */
    isPro: isPaidTier(state.tier),
    limits: state.limits,
    sandboxRuns: state.sandboxRuns,
    monitors: state.monitors,
    suspended: state.suspended,
    platformAdmin: state.platformAdmin,
    billingEnabled: state.billingEnabled,
    canScan: state.scans < state.limits.scans,
    canRunAiAnalysis: state.ai < state.limits.aiAnalyses,
    loading,
    recordScan,
    recordAiAnalysis,
    refresh,
  };
}
