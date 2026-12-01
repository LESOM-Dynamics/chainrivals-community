import { postJson } from "@/lib/authFetch";
import type { BillingInterval, PurchasablePlan } from "@/lib/pricing";

/**
 * Sends the signed-in user to Stripe Checkout (or the billing portal) and returns an
 * error message on failure. Checkout defaults to Pro, billed monthly.
 */
export async function openBilling(
  kind: "checkout" | "portal",
  choice: { plan?: PurchasablePlan; interval?: BillingInterval } = {},
): Promise<string | null> {
  try {
    const body = kind === "checkout" ? { plan: choice.plan ?? "pro", interval: choice.interval ?? "month" } : {};
    const { url } = await postJson<{ url: string }>(`/api/billing/${kind}`, body, "Billing is unavailable right now.");
    window.location.assign(url);
    return null;
  } catch (error: any) {
    return error?.message || "Billing is unavailable right now.";
  }
}
