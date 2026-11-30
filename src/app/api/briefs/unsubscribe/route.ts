import { NextResponse } from "next/server";
import { burstGuard } from "@/lib/server/rateLimit";
import { unsubscribeByToken } from "@/lib/server/briefs/mail";
import { absoluteUrl } from "@/lib/server/briefs/siteUrl";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const limited = burstGuard(request, "briefs-unsubscribe", 20);
  if (limited) return limited;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const token =
    typeof body === "object" && body && "token" in body
      ? String((body as { token: unknown }).token || "")
      : "";
  if (!token) return NextResponse.json({ error: "Token required." }, { status: 400 });
  const result = await unsubscribeByToken(token);
  if (result.ok === false) {
    return NextResponse.json({ error: result.error }, { status: result.status || 500 });
  }
  return NextResponse.json({ ok: true });
}

export async function GET(request: Request) {
  const limited = burstGuard(request, "briefs-unsubscribe-get", 20);
  if (limited) return limited;
  const token = new URL(request.url).searchParams.get("token")?.trim();
  if (!token) return NextResponse.redirect(absoluteUrl("/briefs/unsubscribe"));
  await unsubscribeByToken(token);
  return NextResponse.redirect(absoluteUrl(`/briefs/unsubscribe?token=${encodeURIComponent(token)}`));
}
