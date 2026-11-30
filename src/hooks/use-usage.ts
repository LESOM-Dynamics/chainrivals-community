import { useCallback, useEffect, useState } from "react";
import { USAGE_LIMITS } from "@/lib/constants";
import { authFetch } from "@/lib/authFetch";
import { supabase } from "@/integrations/supabase/client";

const USAGE_EVENT = "chainrivals:usage-changed";

interface UsageState {
  tier: "free" | "pro";
  scans: number;
  ai: number;
  limits: { scans: number; aiAnalyses: number };
  billingEnabled: boolean;
}

const INITIAL: UsageState = { tier: "free", scans: 0, ai: 0, limits: USAGE_LIMITS.free, billingEnabled: false };

let shared: UsageState = INITIAL;
let inflight: Promise<void> | null = null;
const listeners = new Set<(s: UsageState) => void>();

function loadUsage(): Promise<void> {
  if (inflight) return inflight;
  inflight = authFetch("/api/usage")
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (!data || data.error) return;
      shared = { tier: data.tier, scans: data.scans, ai: data.ai, limits: data.limits, billingEnabled: Boolean(data.billingEnabled) };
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
    isPro: state.tier === "pro",
    billingEnabled: state.billingEnabled,
    canScan: state.scans < state.limits.scans,
    canRunAiAnalysis: state.ai < state.limits.aiAnalyses,
    loading,
    recordScan,
    recordAiAnalysis,
    refresh,
  };
}
