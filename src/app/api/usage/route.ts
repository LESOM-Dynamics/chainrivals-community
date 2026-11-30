import { NextResponse } from "next/server";
import { getUsage, identifyCaller } from "@/lib/server/usage";
import { billingEnabledAsync } from "@/lib/server/billing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const usage = await getUsage(await identifyCaller(request));
    return NextResponse.json({ ...usage, billingEnabled: await billingEnabledAsync() });
  } catch (error: any) {
    console.error("Usage route error", error);
    return NextResponse.json({ error: "Usage is temporarily unavailable." }, { status: 503 });
  }
}
