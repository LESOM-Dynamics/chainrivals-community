import { NextResponse } from "next/server";
import { burstGuard } from "@/lib/server/rateLimit";
import { briefsErrorResponse } from "@/lib/server/briefs/http";
import { listArticles } from "@/lib/server/briefs/queries";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const limited = burstGuard(request, "briefs-list", 60);
  if (limited) return limited;

  const url = new URL(request.url);
  const result = await listArticles({
    status: "published",
    category: url.searchParams.get("category") || undefined,
    tag: url.searchParams.get("tag") || undefined,
    q: url.searchParams.get("q") || undefined,
    limit: Number(url.searchParams.get("limit") || 20),
    offset: Number(url.searchParams.get("offset") || 0),
  });
  if (result.ok === false) return briefsErrorResponse(result);
  return NextResponse.json(result);
}
