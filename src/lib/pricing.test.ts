import { describe, expect, it } from "vitest";
import { PLANS, TIERS, isPaidTier, isTier, limitsFor, tierRank } from "./pricing";
import { USAGE_LIMITS } from "./constants";

describe("plan catalog", () => {
  it("orders plans and keeps limits increasing with the plan", () => {
    expect(TIERS).toEqual(["free", "pro", "protocol", "enterprise"]);
    for (let i = 1; i < TIERS.length; i++) {
      const lower = PLANS[TIERS[i - 1]].limits;
      const higher = PLANS[TIERS[i]].limits;
      for (const k of Object.keys(lower) as (keyof typeof lower)[]) expect(higher[k]).toBeGreaterThan(lower[k]);
    }
    expect(tierRank("protocol")).toBeGreaterThan(tierRank("pro"));
  });

  it("has the agreed Pro and Protocol prices and Pro deep-research limit", () => {
    expect(PLANS.pro.monthly).toBe(99);
    expect(PLANS.pro.yearlyPerMonth).toBe(79);
    expect(PLANS.protocol.monthly).toBe(499);
    expect(PLANS.pro.limits.webResearch).toBe(20);
    expect(USAGE_LIMITS.pro).toEqual(PLANS.pro.limits);
  });

  it("applies admin overrides only for valid numbers", () => {
    expect(limitsFor("pro", { scans: 200, monitors: -1, aiAnalyses: Number.NaN })).toEqual({ ...PLANS.pro.limits, scans: 200 });
    expect(limitsFor("free", null)).toEqual(PLANS.free.limits);
  });

  it("recognises tiers", () => {
    expect(isTier("protocol")).toBe(true);
    expect(isTier("gold")).toBe(false);
    expect(isPaidTier("free")).toBe(false);
    expect(isPaidTier("enterprise")).toBe(true);
  });
});
