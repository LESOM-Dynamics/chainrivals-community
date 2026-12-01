// @vitest-environment node
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { USAGE_LIMITS } from "@/lib/constants";
import { metered, resetMemoryUsage } from "./usage";
import { burstGuard, rateLimit, resetRateLimits } from "./rateLimit";
import { verifyStripeSignature } from "./billing";

function request(ip = "203.0.113.7") {
  return new Request("https://chainrivals.test/api/ai", { method: "POST", headers: { "x-forwarded-for": ip } });
}

beforeEach(() => {
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  resetMemoryUsage();
  resetRateLimits();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("metered (in-memory fallback)", () => {
  it("allows the free quota then returns 429 with a usage_limit code", async () => {
    const ok = async () => NextResponse.json({ ok: true });
    for (let i = 0; i < USAGE_LIMITS.free.scans; i++) {
      expect((await metered(request(), "scan", ok)).status).toBe(200);
    }
    const blocked = await metered(request(), "scan", ok);
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).code).toBe("usage_limit");
  });

  it("meters sandbox runs against their own plan limit", async () => {
    const ok = async () => NextResponse.json({ ok: true });
    for (let i = 0; i < USAGE_LIMITS.free.sandboxRuns; i++) {
      expect((await metered(request("192.0.2.44"), "sandbox_run", ok)).status).toBe(200);
    }
    const blocked = await metered(request("192.0.2.44"), "sandbox_run", ok);
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).limitType).toBe("sandbox_run");
    expect((await metered(request("192.0.2.44"), "scan", ok)).status).toBe(200);
  });

  it("counts scans and AI analyses separately and per client", async () => {
    const ok = async () => NextResponse.json({ ok: true });
    for (let i = 0; i < USAGE_LIMITS.free.scans; i++) await metered(request(), "scan", ok);
    expect((await metered(request(), "ai_analysis", ok)).status).toBe(200);
    expect((await metered(request("198.51.100.9"), "scan", ok)).status).toBe(200);
  });

  it("refunds the unit when the work fails", async () => {
    const fail = async () => NextResponse.json({ error: "provider down" }, { status: 500 });
    for (let i = 0; i < USAGE_LIMITS.free.aiAnalyses + 2; i++) await metered(request(), "ai_analysis", fail);
    expect((await metered(request(), "ai_analysis", async () => NextResponse.json({ ok: true }))).status).toBe(200);
  });

  it("refunds the unit when the work throws", async () => {
    for (let i = 0; i < USAGE_LIMITS.free.aiAnalyses + 2; i++) {
      await metered(request(), "ai_analysis", async () => { throw new Error("boom"); }).catch(() => {});
    }
    expect((await metered(request(), "ai_analysis", async () => NextResponse.json({ ok: true }))).status).toBe(200);
  });
});

describe("rate limiting", () => {
  it("blocks after the window limit and recovers after the window", () => {
    const t0 = 1_000_000;
    expect(rateLimit("k", 2, 1000, t0).ok).toBe(true);
    expect(rateLimit("k", 2, 1000, t0 + 1).ok).toBe(true);
    const blocked = rateLimit("k", 2, 1000, t0 + 2);
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
    expect(rateLimit("k", 2, 1000, t0 + 1001).ok).toBe(true);
  });

  it("returns a 429 response from burstGuard per IP", () => {
    expect(burstGuard(request(), "s", 1)).toBeNull();
    expect(burstGuard(request(), "s", 1)?.status).toBe(429);
    expect(burstGuard(request("198.51.100.9"), "s", 1)).toBeNull();
  });
});

describe("Stripe webhook signatures", () => {
  const secret = "whsec_test";
  const body = JSON.stringify({ type: "checkout.session.completed" });
  const sign = (t: number, payload = body) => createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex");

  it("accepts a correctly signed, fresh payload", () => {
    const t = 1_700_000_000;
    expect(verifyStripeSignature(body, `t=${t},v1=${sign(t)}`, secret, 300, t + 10)).toBe(true);
  });

  it("rejects tampered bodies, wrong secrets, stale timestamps, and missing headers", () => {
    const t = 1_700_000_000;
    expect(verifyStripeSignature(`${body} `, `t=${t},v1=${sign(t)}`, secret, 300, t)).toBe(false);
    expect(verifyStripeSignature(body, `t=${t},v1=${sign(t)}`, "whsec_other", 300, t)).toBe(false);
    expect(verifyStripeSignature(body, `t=${t},v1=${sign(t)}`, secret, 300, t + 301)).toBe(false);
    expect(verifyStripeSignature(body, null, secret)).toBe(false);
  });
});
