import { NextResponse } from "next/server";
import { burstGuard } from "@/lib/server/rateLimit";
import { confirmSubscription } from "@/lib/server/briefs/mail";
import { absoluteUrl } from "@/lib/server/briefs/siteUrl";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const limited = burstGuard(request, "briefs-confirm", 30);
  if (limited) return limited;
  const token = new URL(request.url).searchParams.get("token")?.trim();
  if (!token) {
    return NextResponse.redirect(absoluteUrl("/briefs/confirm"));
  }
  await confirmSubscription(token);
  return NextResponse.redirect(absoluteUrl(`/briefs/confirm?token=${encodeURIComponent(token)}`));
}
