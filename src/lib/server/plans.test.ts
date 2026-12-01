// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { availablePlanPrices, parsePlanRequest, planPriceId, tierForPriceId } from "./plans";
import { applyPlanStripeEvent } from "./billingEvents";

beforeEach(() => {
  vi.stubEnv("STRIPE_PRICE_ID", "price_pro_m");
  vi.stubEnv("STRIPE_PRICE_ID_YEARLY", "price_pro_y");
  vi.stubEnv("STRIPE_PROTOCOL_PRICE_ID", "price_proto_m");
  vi.stubEnv("STRIPE_PROTOCOL_PRICE_ID_YEARLY", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("plan prices", () => {
  it("maps plan and interval to Stripe prices and back", () => {
    expect(planPriceId("pro", "month")).toBe("price_pro_m");
    expect(planPriceId("pro", "year")).toBe("price_pro_y");
    expect(planPriceId("protocol", "year")).toBeNull();
    expect(tierForPriceId("price_proto_m")).toBe("protocol");
    expect(tierForPriceId("price_pro_y")).toBe("pro");
    expect(tierForPriceId("price_other")).toBeNull();
    expect(availablePlanPrices()).toEqual([
      { plan: "pro", interval: "month" },
      { plan: "pro", interval: "year" },
      { plan: "protocol", interval: "month" },
    ]);
  });

  it("prefers the Stripe connector's Pro price when given", () => {
    expect(planPriceId("pro", "month", "price_from_connector")).toBe("price_from_connector");
    expect(tierForPriceId("price_from_connector", "price_from_connector")).toBe("pro");
  });

  it("defaults bad requests to Pro monthly", () => {
    expect(parsePlanRequest({ plan: "enterprise", interval: "weekly" })).toEqual({ plan: "pro", interval: "month" });
    expect(parsePlanRequest({ plan: "protocol", interval: "year" })).toEqual({ plan: "protocol", interval: "year" });
  });
});

describe("plan stripe events", () => {
  const db = () => ({
    updateById: vi.fn(async () => ({ error: null })),
    updateBySubscription: vi.fn(async () => ({ error: null })),
  });

  it("upgrades to the plan in checkout metadata", async () => {
    const w = db();
    await applyPlanStripeEvent({ type: "checkout.session.completed", data: { object: { mode: "subscription", client_reference_id: "u1", customer: "cus", subscription: "sub", metadata: { plan: "protocol" } } } }, w);
    expect(w.updateById).toHaveBeenCalledWith("u1", expect.objectContaining({ tier: "protocol", stripe_subscription_id: "sub" }));
  });

  it("follows portal plan switches by price and downgrades on cancel", async () => {
    const w = db();
    await applyPlanStripeEvent({ type: "customer.subscription.updated", data: { object: { id: "sub", status: "active", items: { data: [{ price: { id: "price_proto_m" } }] }, metadata: { plan: "pro" } } } }, w);
    expect(w.updateBySubscription).toHaveBeenLastCalledWith("sub", expect.objectContaining({ tier: "protocol" }));
    await applyPlanStripeEvent({ type: "customer.subscription.deleted", data: { object: { id: "sub", status: "canceled" } } }, w);
    expect(w.updateBySubscription).toHaveBeenLastCalledWith("sub", expect.objectContaining({ tier: "free", subscription_status: "canceled" }));
  });

  it("treats legacy subscriptions without metadata as Pro and ignores Investigator events", async () => {
    const w = db();
    await applyPlanStripeEvent({ type: "customer.subscription.updated", data: { object: { id: "old", status: "active" } } }, w);
    expect(w.updateBySubscription).toHaveBeenCalledWith("old", expect.objectContaining({ tier: "pro" }));
    expect(await applyPlanStripeEvent({ type: "checkout.session.completed", data: { object: { mode: "subscription", metadata: { product: "investigator" } } } }, w)).toBe("ignored");
  });
});
