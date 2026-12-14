import { NextResponse } from "next/server";
import { identifyCaller } from "@/lib/server/usage";
import { isCloudEdition } from "@/lib/edition";
import { CloudLinkError, cloudFetch, getCloudConnection } from "@/lib/server/cloudConnection/client";

export const runtime = "nodejs";

/**
 * Open an Investigator case in the linked ChainRivals Cloud workspace from a Threat Monitor alert.
 * Returns the case URL. Without a link, the app falls back to the hand-off link.
 */
export async function POST(request: Request) {
  if (isCloudEdition()) return NextResponse.json({ error: "Not available in ChainRivals Cloud." }, { status: 404 });
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const conn = await getCloudConnection();
  if (!conn) return NextResponse.json({ error: "This install is not linked to ChainRivals Cloud.", code: "not_linked" }, { status: 409 });
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  try {
    const out = await cloudFetch<{ investigationId: string; url: string }>(conn, "/escalate", { body });
    return NextResponse.json(out, { status: 201 });
  } catch (e) {
    if (e instanceof CloudLinkError) return NextResponse.json({ error: e.message, ...e.extra }, { status: e.status });
    throw e;
  }
}
