import type { EgressEnforcement, SandboxProvider, SandboxProviderId } from "./types";

/**
 * Sandbox failover. When the chosen provider can't start a sandbox (outage,
 * no capacity, bad credentials), the run moves to the next connected provider.
 *
 * SANDBOX_FAILOVER:
 *   (unset) / "safe"  only to providers whose egress control is as strong or stronger
 *                     (dynamic > static > none), so a run never silently gets weaker isolation
 *   "any"             to any connected provider
 *   "off"             never
 * A provider the user picks explicitly is never failed over.
 */
export type FailoverMode = "safe" | "any" | "off";

export interface SandboxCandidate {
  provider: SandboxProvider;
  providerId: SandboxProviderId;
  source: "connector" | "env";
  installationId?: string;
}

const RANK: Record<EgressEnforcement, number> = { dynamic: 3, static: 2, none: 1 };

export function failoverMode(raw = process.env.SANDBOX_FAILOVER): FailoverMode {
  const v = (raw || "").trim().toLowerCase();
  if (v === "off" || v === "0" || v === "false") return "off";
  if (v === "any") return "any";
  return "safe";
}

/** Fallbacks for `primary`, in order, filtered by the failover mode. */
export function failoverCandidates(primary: SandboxCandidate, others: SandboxCandidate[], mode: FailoverMode = failoverMode()): SandboxCandidate[] {
  if (mode === "off") return [];
  const seen = new Set<SandboxProviderId>([primary.providerId]);
  const out: SandboxCandidate[] = [];
  for (const c of others) {
    if (seen.has(c.providerId)) continue;
    seen.add(c.providerId);
    if (mode === "safe" && RANK[c.provider.egressEnforcement] < RANK[primary.provider.egressEnforcement]) continue;
    out.push(c);
  }
  return out;
}
