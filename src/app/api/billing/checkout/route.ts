import { NextResponse } from "next/server";
import { appUrl, resolveStripeConfig, stripeRequestWithConfig } from "@/lib/server/billing";
import { identifyCaller, suspendedResponse } from "@/lib/server/usage";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { parsePlanRequest, planPriceId } from "@/lib/server/plans";
import { PLANS, tierRank } from "@/lib/pricing";

export const runtime = "nodejs";

/** Stripe Checkout for a WatchTower Cloud plan. Body: { plan: "pro" | "protocol", interval: "month" | "year" }. */
export async function POST(request: Request) {
  const stripe = await resolveStripeConfig();
  if (!stripe) return NextResponse.json({ error: "Upgrades are not available on this deployment yet." }, { status: 503 });
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in before upgrading." }, { status: 401 });
  if (caller.suspended) return suspendedResponse();

  const { plan, interval } = parsePlanRequest(await request.json().catch(() => ({})));
  if (tierRank(caller.tier) >= tierRank(plan)) {
    return NextResponse.json({ error: `You are already on ${PLANS[caller.tier].name}.` }, { status: 409 });
  }

  const admin = getSupabaseAdmin()!;
  const { data: profile } = await admin
    .from("profiles")
    .select("email, stripe_customer_id, stripe_subscription_id, subscription_status")
    .eq("id", caller.userId)
    .maybeSingle();

  // An existing paid subscription is changed in the Stripe portal (prorated), never duplicated.
  if (profile?.stripe_subscription_id && ["active", "trialing", "past_due"].includes(profile.subscription_status || "")) {
    return NextResponse.json(
      { error: "Change your plan from Manage billing so your current subscription is prorated.", code: "use_portal" },
      { status: 409 },
    );
  }

  const priceId = planPriceId(plan, interval, stripe.source === "installation" ? stripe.priceId : null);
  if (!priceId) {
    return NextResponse.json({ error: `${PLANS[plan].name} (${interval === "year" ? "yearly" : "monthly"}) is not available yet.` }, { status: 503 });
  }

  const base = appUrl(request);
  const params: Record<string, string> = {
    mode: "subscription",
    "line_items[0][price]": priceId,
    "line_items[0][quantity]": "1",
    success_url: `${base}/?upgrade=success`,
    cancel_url: `${base}/pricing?upgrade=cancelled`,
    client_reference_id: caller.userId,
    "metadata[user_id]": caller.userId,
    "metadata[plan]": plan,
    "metadata[interval]": interval,
    "subscription_data[metadata][user_id]": caller.userId,
    "subscription_data[metadata][plan]": plan,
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
