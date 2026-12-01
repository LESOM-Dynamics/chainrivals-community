import { NextResponse } from "next/server";
import { getUsage, identifyCaller } from "@/lib/server/usage";
import { resolveStripeConfig } from "@/lib/server/billing";
import { availablePlanPrices } from "@/lib/server/plans";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const usage = await getUsage(await identifyCaller(request));
    const stripe = await resolveStripeConfig();
    return NextResponse.json({
      ...usage,
      billingEnabled: Boolean(stripe),
      purchasable: stripe ? availablePlanPrices(stripe.source === "installation" ? stripe.priceId : null) : [],
    });
  } catch (error: any) {
    console.error("Usage route error", error);
    return NextResponse.json({ error: "Usage is temporarily unavailable." }, { status: 503 });
  }
}
