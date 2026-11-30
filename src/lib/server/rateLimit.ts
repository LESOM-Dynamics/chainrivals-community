import { createHash } from "node:crypto";
import { NextResponse } from "next/server";

const buckets = new Map<string, number[]>();
const MAX_KEYS = 10_000;

/**
 * In-memory sliding-window limiter. Per server instance only, so it caps bursts
 * rather than enforcing a global quota; monthly quotas live in `usage.ts`.
 */
export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): { ok: boolean; retryAfterSec: number } {
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) {
    buckets.set(key, hits);
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((windowMs - (now - hits[0])) / 1000)) };
  }
  hits.push(now);
  if (!buckets.has(key) && buckets.size >= MAX_KEYS) buckets.delete(buckets.keys().next().value as string);
  buckets.set(key, hits);
  return { ok: true, retryAfterSec: 0 };
}

export function resetRateLimits() {
  buckets.clear();
}

export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}

export function hashedClientKey(request: Request): string {
  const salt = process.env.WALLET_AUTH_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || "chainrivals";
  return createHash("sha256").update(`${salt}:${clientIp(request)}`).digest("hex").slice(0, 32);
}

/** Returns a 429 response when the caller's IP exceeds `limit` requests per `windowMs` for `scope`. */
export function burstGuard(request: Request, scope: string, limit: number, windowMs = 60_000): NextResponse | null {
  const result = rateLimit(`${scope}:${hashedClientKey(request)}`, limit, windowMs);
  if (result.ok) return null;
  return NextResponse.json(
    { error: "Too many requests. Please slow down and try again shortly.", code: "rate_limited" },
    { status: 429, headers: { "Retry-After": String(result.retryAfterSec) } },
  );
}
