import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { identifyCaller } from "@/lib/server/usage";
import { burstGuard } from "@/lib/server/rateLimit";
import { requireBriefsEditor } from "@/lib/server/briefs/authz";
import { briefsErrorResponse } from "@/lib/server/briefs/http";
import { createArticle, listArticles, studioMetrics } from "@/lib/server/briefs/queries";
import { BriefArticleWriteInput } from "@/lib/server/briefs/types";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const limited = burstGuard(request, "briefs-studio-list", 40);
  if (limited) return limited;
  const caller = await identifyCaller(request);
  const access = await requireBriefsEditor(caller.userId);
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  const url = new URL(request.url);
  if (url.searchParams.get("metrics") === "1") {
    const metrics = await studioMetrics();
    if (metrics.ok === false) return briefsErrorResponse(metrics);
    return NextResponse.json(metrics);
  }

  const statusParam = url.searchParams.get("status") || "any";
  const status =
    statusParam === "draft" || statusParam === "published" || statusParam === "archived"
      ? statusParam
      : "any";

  const result = await listArticles({
    status,
    q: url.searchParams.get("q") || undefined,
    limit: Number(url.searchParams.get("limit") || 50),
    offset: Number(url.searchParams.get("offset") || 0),
  });
  if (result.ok === false) return briefsErrorResponse(result);
  return NextResponse.json(result);
}

export async function POST(request: Request) {
  const limited = burstGuard(request, "briefs-studio-create", 20);
  if (limited) return limited;
  const caller = await identifyCaller(request);
  const access = await requireBriefsEditor(caller.userId);
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const parsed = BriefArticleWriteInput.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((i) => i.message).join("; ") },
      { status: 400 },
    );
  }

  const result = await createArticle(caller.userId!, parsed.data);
  if (result.ok === false) return briefsErrorResponse(result);
  if (result.article.status === "published") {
    revalidatePath("/briefs");
    revalidatePath(`/briefs/${result.article.slug}`);
    revalidatePath(`/briefs/category/${result.article.category_slug}`);
    revalidatePath("/briefs/feed.xml");
    revalidatePath("/sitemap.xml");
  }
  return NextResponse.json(result, { status: 201 });
}
