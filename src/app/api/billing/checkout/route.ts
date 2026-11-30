import { NextResponse } from "next/server";
import { appUrl, resolveStripeConfig, stripeRequestWithConfig } from "@/lib/server/billing";
import { identifyCaller } from "@/lib/server/usage";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const stripe = await resolveStripeConfig();
  if (!stripe) return NextResponse.json({ error: "Upgrades are not available on this deployment yet." }, { status: 503 });
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in before upgrading." }, { status: 401 });
  if (caller.tier === "pro") return NextResponse.json({ error: "You are already on Pro." }, { status: 409 });

  const admin = getSupabaseAdmin()!;
  const { data: profile } = await admin.from("profiles").select("email, stripe_customer_id").eq("id", caller.userId).maybeSingle();
  const base = appUrl(request);
  const params: Record<string, string> = {
    mode: "subscription",
    "line_items[0][price]": stripe.priceId,
    "line_items[0][quantity]": "1",
    success_url: `${base}/?upgrade=success`,
    cancel_url: `${base}/?upgrade=cancelled`,
    client_reference_id: caller.userId,
    "metadata[user_id]": caller.userId,
    "subscription_data[metadata][user_id]": caller.userId,
    allow_promotion_codes: "true",
  };
  if (profile?.stripe_customer_id) params.customer = profile.stripe_customer_id;
  else if (profile?.email && !profile.email.endsWith(`@${process.env.WALLET_AUTH_EMAIL_DOMAIN || "wallet.chainrivals.app"}`)) {
    params.customer_email = profile.email;
  }

  try {
    const session = await stripeRequestWithConfig<{ url: string }>(stripe, "checkout/sessions", params);
    return NextResponse.json({ url: session.url });
  } catch (error: any) {
    console.error("Stripe checkout failed", error);
    return NextResponse.json({ error: "Could not start checkout. Please try again." }, { status: 502 });
  }
}
