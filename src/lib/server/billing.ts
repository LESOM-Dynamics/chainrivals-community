import { createHmac, timingSafeEqual } from "node:crypto";
import { resolveStripeConfig, type StripeConfig } from "./connectors/capabilities/billingStripe";

/** Sync check for UI gates — env only. Prefer billingEnabledAsync for request paths. */
export function billingEnabled(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PRICE_ID && process.env.STRIPE_WEBHOOK_SECRET);
}

export async function billingEnabledAsync(): Promise<boolean> {
  return Boolean(await resolveStripeConfig());
}

export async function stripeRequestWithConfig<T = any>(
  config: StripeConfig,
  path: string,
  params: Record<string, string>,
): Promise<T> {
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error?.message || `Stripe request failed (${response.status}).`);
  return data as T;
}

/** @deprecated Prefer stripeRequestWithConfig after resolveStripeConfig(). */
export async function stripeRequest<T = any>(path: string, params: Record<string, string>): Promise<T> {
  const config = await resolveStripeConfig();
  if (!config) throw new Error("Billing is not configured.");
  return stripeRequestWithConfig(config, path, params);
}

/** Verifies a `Stripe-Signature` header (v1 scheme) against the raw request body. */
export function verifyStripeSignature(rawBody: string, header: string | null, secret: string, toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000)): boolean {
  if (!header) return false;
  const parts = header.split(",").map((p) => p.split("=") as [string, string]);
  const timestamp = Number(parts.find(([k]) => k === "t")?.[1]);
  const signatures = parts.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!Number.isFinite(timestamp) || signatures.length === 0) return false;
  if (Math.abs(nowSec - timestamp) > toleranceSec) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex"));
  return signatures.some((sig) => {
    const given = Buffer.from(sig);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

export function appUrl(request: Request): string {
  return (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin).replace(/\/$/, "");
}

export { resolveStripeConfig };
