import { NextResponse } from "next/server";
import { appUrl, resolveStripeConfig, stripeRequestWithConfig } from "@/lib/server/billing";
import { identifyCaller } from "@/lib/server/usage";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const stripe = await resolveStripeConfig();
  if (!stripe) return NextResponse.json({ error: "Billing is not available on this deployment." }, { status: 503 });
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in to manage billing." }, { status: 401 });

  const { data: profile } = await getSupabaseAdmin()!.from("profiles").select("stripe_customer_id").eq("id", caller.userId).maybeSingle();
  if (!profile?.stripe_customer_id) return NextResponse.json({ error: "No subscription found for this account." }, { status: 404 });

  try {
    const session = await stripeRequestWithConfig<{ url: string }>(stripe, "billing_portal/sessions", {
      customer: profile.stripe_customer_id,
      return_url: `${appUrl(request)}/`,
    });
    return NextResponse.json({ url: session.url });
  } catch (error: any) {
    console.error("Stripe portal failed", error);
    return NextResponse.json({ error: "Could not open billing portal." }, { status: 502 });
  }
}
