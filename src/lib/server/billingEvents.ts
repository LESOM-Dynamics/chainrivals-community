import { isTier, type Tier } from "@/lib/pricing";
import { tierForPriceId } from "./plans";

const ACTIVE = new Set(["active", "trialing", "past_due"]);

export interface ProfileWriter {
  updateById(userId: string, patch: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
  updateBySubscription(subscriptionId: string, patch: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
}

function planFrom(object: any, fallbackProMonthly?: string | null): Tier {
  const fromPrice = tierForPriceId(object?.items?.data?.[0]?.price?.id, fallbackProMonthly);
  if (fromPrice) return fromPrice;
  const fromMeta = object?.metadata?.plan;
  if (isTier(fromMeta) && fromMeta !== "free") return fromMeta;
  return "pro"; // subscriptions created before plans existed were all Pro
}

/**
 * Applies one Stripe event to profiles.tier. Investigator events are handled by the
 * Cloud webhook and ignored here. Returns what it did (for logs/tests).
 */
export async function applyPlanStripeEvent(
  event: any,
  db: ProfileWriter,
  fallbackProMonthly?: string | null,
): Promise<"upgraded" | "updated" | "ignored"> {
  const object = event?.data?.object ?? {};
  if (object.metadata?.product === "investigator") return "ignored";
  const now = new Date().toISOString();

  if (event.type === "checkout.session.completed" && object.mode === "subscription") {
    const userId = object.client_reference_id || object.metadata?.user_id;
    if (!userId) return "ignored";
    const { error } = await db.updateById(userId, {
      tier: planFrom(object, fallbackProMonthly),
      stripe_customer_id: object.customer,
      stripe_subscription_id: object.subscription,
      subscription_status: "active",
      updated_at: now,
    });
    if (error) throw new Error(error.message);
    return "upgraded";
  }

  if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
    const status = event.type === "customer.subscription.deleted" ? "canceled" : object.status;
    const { error } = await db.updateBySubscription(object.id, {
      tier: ACTIVE.has(status) ? planFrom(object, fallbackProMonthly) : "free",
      subscription_status: status,
      updated_at: now,
    });
    if (error) throw new Error(error.message);
    return "updated";
  }
  return "ignored";
}
