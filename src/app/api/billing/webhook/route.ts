import { NextResponse } from "next/server";
import { resolveStripeConfig, verifyStripeSignature } from "@/lib/server/billing";
import { applyPlanStripeEvent } from "@/lib/server/billingEvents";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const admin = getSupabaseAdmin();
  const stripe = await resolveStripeConfig();
  if (!stripe || !admin) return NextResponse.json({ error: "Billing is not configured." }, { status: 503 });

  const raw = await request.text();
  if (!verifyStripeSignature(raw, request.headers.get("stripe-signature"), stripe.webhookSecret)) {
    return NextResponse.json({ error: "Invalid signature." }, { status: 400 });
  }

  const event = JSON.parse(raw);
  // Investigator (Cloud) subscriptions are handled by their own webhook; never grant a plan for them.
  if (event?.data?.object?.metadata?.product === "investigator") {
    return NextResponse.json({ received: true, ignored: "investigator" });
  }

  try {
    await applyPlanStripeEvent(
      event,
      {
        updateById: async (id, patch) => admin.from("profiles").update(patch).eq("id", id),
        updateBySubscription: async (sub, patch) => admin.from("profiles").update(patch).eq("stripe_subscription_id", sub),
      },
      stripe.source === "installation" ? stripe.priceId : null,
    );
  } catch (error: any) {
    console.error("Stripe webhook handling failed", error);
    return NextResponse.json({ error: "Webhook processing failed." }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
