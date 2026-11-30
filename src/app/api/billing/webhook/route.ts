import { NextResponse } from "next/server";
import { resolveStripeConfig, verifyStripeSignature } from "@/lib/server/billing";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

export const runtime = "nodejs";

const ACTIVE = new Set(["active", "trialing", "past_due"]);

export async function POST(request: Request) {
  const admin = getSupabaseAdmin();
  const stripe = await resolveStripeConfig();
  if (!stripe || !admin) return NextResponse.json({ error: "Billing is not configured." }, { status: 503 });

  const raw = await request.text();
  if (!verifyStripeSignature(raw, request.headers.get("stripe-signature"), stripe.webhookSecret)) {
    return NextResponse.json({ error: "Invalid signature." }, { status: 400 });
  }

  const event = JSON.parse(raw);
  const object = event?.data?.object ?? {};
  // Investigator (Cloud) subscriptions are handled by their own webhook; never grant Pro for them.
  if (object.metadata?.product === "investigator") return NextResponse.json({ received: true, ignored: "investigator" });

  try {
    if (event.type === "checkout.session.completed" && object.mode === "subscription") {
      const userId = object.client_reference_id || object.metadata?.user_id;
      if (userId) {
        const { error } = await admin.from("profiles").update({
          tier: "pro",
          stripe_customer_id: object.customer,
          stripe_subscription_id: object.subscription,
          subscription_status: "active",
          updated_at: new Date().toISOString(),
        }).eq("id", userId);
        if (error) throw error;
      }
    } else if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
      const status = event.type === "customer.subscription.deleted" ? "canceled" : object.status;
      const { error } = await admin.from("profiles").update({
        tier: ACTIVE.has(status) ? "pro" : "free",
        subscription_status: status,
        updated_at: new Date().toISOString(),
      }).eq("stripe_subscription_id", object.id);
      if (error) throw error;
    }
  } catch (error: any) {
    console.error("Stripe webhook handling failed", error);
    return NextResponse.json({ error: "Webhook processing failed." }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
