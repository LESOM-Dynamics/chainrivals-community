import { NextResponse } from "next/server";
import { burstGuard } from "@/lib/server/rateLimit";
import { startSubscription } from "@/lib/server/briefs/mail";
import { SubscribeInput } from "@/lib/server/briefs/types";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const limited = burstGuard(request, "briefs-subscribe", 10);
  if (limited) return limited;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const parsed = SubscribeInput.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  }

  const result = await startSubscription(parsed.data.email, parsed.data.source);
  if (result.ok === false) {
    return NextResponse.json({ error: result.error }, { status: result.status || 500 });
  }
  return NextResponse.json({ ok: true, pending: result.pending });
}
