import { postJson } from "@/lib/authFetch";

/** Sends the signed-in user to Stripe Checkout (or the billing portal) and returns an error message on failure. */
export async function openBilling(kind: "checkout" | "portal"): Promise<string | null> {
  try {
    const { url } = await postJson<{ url: string }>(`/api/billing/${kind}`, {}, "Billing is unavailable right now.");
    window.location.assign(url);
    return null;
  } catch (error: any) {
    return error?.message || "Billing is unavailable right now.";
  }
}
