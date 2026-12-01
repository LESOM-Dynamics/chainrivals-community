import type { BillingInterval, PurchasablePlan, Tier } from "@/lib/pricing";

/**
 * Stripe price IDs per plan and billing interval (server-only env).
 *
 * STRIPE_PRICE_ID is the original Pro monthly price; it may also come from the
 * system Stripe connector (`fallbackProMonthly`).
 */
function env(name: string): string | null {
  return process.env[name]?.trim() || null;
}

export function planPriceId(plan: PurchasablePlan, interval: BillingInterval, fallbackProMonthly?: string | null): string | null {
  if (plan === "pro") {
    return interval === "year" ? env("STRIPE_PRICE_ID_YEARLY") : fallbackProMonthly || env("STRIPE_PRICE_ID");
  }
  return interval === "year" ? env("STRIPE_PROTOCOL_PRICE_ID_YEARLY") : env("STRIPE_PROTOCOL_PRICE_ID");
}

/** Which self-serve plans and intervals this deployment can sell. */
export function availablePlanPrices(fallbackProMonthly?: string | null) {
  const out: Array<{ plan: PurchasablePlan; interval: BillingInterval }> = [];
  for (const plan of ["pro", "protocol"] as const) {
    for (const interval of ["month", "year"] as const) {
      if (planPriceId(plan, interval, fallbackProMonthly)) out.push({ plan, interval });
    }
  }
  return out;
}

/** Maps a Stripe price back to the plan it unlocks (used by webhooks, incl. portal plan switches). */
export function tierForPriceId(priceId: string | null | undefined, fallbackProMonthly?: string | null): Tier | null {
  if (!priceId) return null;
  for (const plan of ["pro", "protocol"] as const) {
    for (const interval of ["month", "year"] as const) {
      if (planPriceId(plan, interval, fallbackProMonthly) === priceId) return plan;
    }
  }
  return null;
}

export function parsePlanRequest(body: unknown): { plan: PurchasablePlan; interval: BillingInterval } {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const plan: PurchasablePlan = b.plan === "protocol" ? "protocol" : "pro";
  const interval: BillingInterval = b.interval === "year" ? "year" : "month";
  return { plan, interval };
}
