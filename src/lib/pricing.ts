/**
 * ChainRivals plan catalog — single source of truth for plan names, display prices
 * and monthly limits. Client-safe (no secrets). Stripe price IDs live in env vars
 * (see src/lib/server/plans.ts); the amounts below are what the UI shows and must
 * match the prices configured in Stripe.
 *
 * Rationale for each number: see docs/PRICING.md.
 */

export type Tier = "free" | "pro" | "protocol" | "enterprise";
export type BillingInterval = "month" | "year";
/** Plans a customer can buy self-serve (Enterprise is sales-led / admin-assigned). */
export type PurchasablePlan = "pro" | "protocol";

export interface PlanLimits {
  scans: number;
  aiAnalyses: number;
  webResearch: number;
  sandboxRuns: number;
  monitors: number;
}

/** ChainRivals Cloud features for Compute (machines in a VM on your hardware or ours). */
export interface ComputeEntitlements {
  /** Watchers that run always-on on ChainRivals-hosted VMs. */
  hostedWatchers: number;
  /** Minutes of hosted-VM time per month (commands, PoCs, watcher scans on the hosted pool). */
  hostedMinutes: number;
  /** Machine groups, schedules, approval policies and audit-log export. */
  governance: boolean;
  /** The ChainRivals network intel feed (signals pooled across workspaces). */
  networkFeed: boolean;
  /** Self-hosted Community installs that can link to this workspace. */
  cloudLinks: number;
}

export interface PlanDefinition {
  id: Tier;
  name: string;
  /** USD per month when billed monthly; null = free or custom. */
  monthly: number | null;
  /** USD per month when billed yearly; null = not offered. */
  yearlyPerMonth: number | null;
  seats: number | null;
  limits: PlanLimits;
  compute: ComputeEntitlements;
  blurb: string;
  features: string[];
  selfServe: boolean;
}

export const PLANS: Record<Tier, PlanDefinition> = {
  free: {
    id: "free",
    name: "Free",
    monthly: 0,
    yearlyPerMonth: null,
    seats: 1,
    limits: { scans: 5, aiAnalyses: 3, webResearch: 3, sandboxRuns: 2, monitors: 1 },
    compute: { hostedWatchers: 0, hostedMinutes: 0, governance: false, networkFeed: false, cloudLinks: 1 },
    blurb: "Try WatchTower on a live contract.",
    features: ["Multi-chain scanner", "Threat Monitor feed", "1 monitored contract"],
    selfServe: false,
  },
  pro: {
    id: "pro",
    name: "Pro",
    monthly: 99,
    yearlyPerMonth: 79,
    seats: 3,
    limits: { scans: 50, aiAnalyses: 30, webResearch: 20, sandboxRuns: 25, monitors: 10 },
    compute: { hostedWatchers: 2, hostedMinutes: 600, governance: false, networkFeed: true, cloudLinks: 1 },
    blurb: "For builders shipping and watching a handful of contracts.",
    features: ["10 monitored contracts", "AI reports and deep research", "Foundry PoCs in a sandbox", "Live intel refresh", "2 always-on hosted watchers", "ChainRivals network intel feed"],
    selfServe: true,
  },
  protocol: {
    id: "protocol",
    name: "Protocol",
    monthly: 499,
    yearlyPerMonth: 417,
    seats: 10,
    limits: { scans: 500, aiAnalyses: 300, webResearch: 150, sandboxRuns: 250, monitors: 50 },
    compute: { hostedWatchers: 10, hostedMinutes: 3000, governance: true, networkFeed: true, cloudLinks: 3 },
    blurb: "For live protocols that need monitoring their team can rely on.",
    features: ["50 monitored contracts", "10 always-on hosted watchers", "Machine groups, approval policies, audit export", "Alerts to Slack, PagerDuty and more", "Priority support"],
    selfServe: true,
  },
  enterprise: {
    id: "enterprise",
    name: "Enterprise",
    monthly: null,
    yearlyPerMonth: null,
    seats: null,
    limits: { scans: 5000, aiAnalyses: 3000, webResearch: 1000, sandboxRuns: 2000, monitors: 500 },
    compute: { hostedWatchers: 50, hostedMinutes: 20000, governance: true, networkFeed: true, cloudLinks: 20 },
    blurb: "Uptime commitments, custom monitors and managed hosting in your cloud.",
    features: ["Custom limits", "Uptime commitment", "Managed hosting in your VPC", "50 always-on hosted watchers"],
    selfServe: false,
  },
};

export const TIERS: Tier[] = ["free", "pro", "protocol", "enterprise"];

export function isTier(value: unknown): value is Tier {
  return typeof value === "string" && (TIERS as string[]).includes(value);
}

export function isPaidTier(tier: Tier): boolean {
  return tier !== "free";
}

/** Higher index = higher plan. */
export function tierRank(tier: Tier): number {
  return TIERS.indexOf(tier);
}

export type QuotaOverrides = Partial<PlanLimits>;

/** Plan limits with per-account overrides set by a platform admin. */
export function limitsFor(tier: Tier, overrides?: QuotaOverrides | null): PlanLimits {
  const base = PLANS[tier].limits;
  if (!overrides) return { ...base };
  const out = { ...base };
  for (const key of Object.keys(base) as (keyof PlanLimits)[]) {
    const v = overrides[key];
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) out[key] = Math.floor(v);
  }
  return out;
}

/** Investigator (ChainRivals Cloud) display prices. */
export const INVESTIGATOR_PRICING = {
  monthly: 1500,
  yearly: 15000,
  incidentPass: 7500,
  incidentPassDays: 30,
  seats: 3,
  extraSeatMonthly: 400,
  activeCasesPerMonth: 5,
} as const;

export function formatUsd(amount: number): string {
  return `$${amount.toLocaleString("en-US")}`;
}
