import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { decryptCredentials } from "../vault";

export interface StripeConfig {
  secretKey: string;
  priceId: string;
  webhookSecret: string;
  source: "installation" | "env";
  installationId?: string;
}

/** Prefer healthy system Stripe installation; fall back to env. */
export async function resolveStripeConfig(): Promise<StripeConfig | null> {
  const admin = getSupabaseAdmin();
  if (admin) {
    const { data } = await admin
      .from("connector_installations")
      .select("*")
      .eq("provider_id", "stripe")
      .eq("scope", "system")
      .eq("status", "connected")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data?.credentials_encrypted) {
      try {
        const credentials = decryptCredentials(data.credentials_encrypted);
        if (credentials.secret_key && credentials.price_id && credentials.webhook_secret) {
          return {
            secretKey: credentials.secret_key,
            priceId: credentials.price_id,
            webhookSecret: credentials.webhook_secret,
            source: "installation",
            installationId: data.id,
          };
        }
      } catch {
        /* fall through to env */
      }
    }
  }

  if (process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PRICE_ID && process.env.STRIPE_WEBHOOK_SECRET) {
    return {
      secretKey: process.env.STRIPE_SECRET_KEY,
      priceId: process.env.STRIPE_PRICE_ID,
      webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
      source: "env",
    };
  }
  return null;
}

export async function billingEnabledAsync(): Promise<boolean> {
  return Boolean(await resolveStripeConfig());
}
