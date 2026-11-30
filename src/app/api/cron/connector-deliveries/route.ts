import { NextResponse } from "next/server";
import { processDeliveryQueue } from "@/lib/server/connectors/capabilities/notify";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Vercel Cron: process outbound connector delivery queue. */
export async function GET(request: Request) {
  const auth = request.headers.get("authorization");
  const secret = process.env.CRON_SECRET;
  if (secret && auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  const result = await processDeliveryQueue(25);
  return NextResponse.json(result);
}
