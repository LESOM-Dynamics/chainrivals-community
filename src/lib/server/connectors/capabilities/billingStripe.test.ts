// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server/supabaseAdmin", () => ({
  getSupabaseAdmin: () => null,
}));

describe("resolveStripeConfig", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("falls back to env when no installation exists", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_abc");
    vi.stubEnv("STRIPE_PRICE_ID", "price_abc");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_abc");
    const { resolveStripeConfig } = await import("./billingStripe");
    const config = await resolveStripeConfig();
    expect(config).toEqual({
      secretKey: "sk_test_abc",
      priceId: "price_abc",
      webhookSecret: "whsec_abc",
      source: "env",
    });
  });

  it("returns null when env and installations are absent", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    vi.stubEnv("STRIPE_PRICE_ID", "");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    const { resolveStripeConfig } = await import("./billingStripe");
    expect(await resolveStripeConfig()).toBeNull();
  });
});
