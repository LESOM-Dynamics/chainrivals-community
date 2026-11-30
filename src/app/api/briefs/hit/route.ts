import { NextResponse } from "next/server";
import { burstGuard } from "@/lib/server/rateLimit";
import { briefsErrorResponse } from "@/lib/server/briefs/http";
import { incrementHit } from "@/lib/server/briefs/queries";
import { HitInput } from "@/lib/server/briefs/types";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const limited = burstGuard(request, "briefs-hit", 120);
  if (limited) return limited;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const parsed = HitInput.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid hit payload." }, { status: 400 });
  }

  const result = await incrementHit(parsed.data.slug, parsed.data.kind);
  if (result.ok === false) return briefsErrorResponse(result);
  return NextResponse.json({ ok: true });
}
