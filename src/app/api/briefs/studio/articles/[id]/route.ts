import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { identifyCaller } from "@/lib/server/usage";
import { burstGuard } from "@/lib/server/rateLimit";
import { requireBriefsEditor } from "@/lib/server/briefs/authz";
import { briefsErrorResponse } from "@/lib/server/briefs/http";
import {
  deleteArticle,
  getArticleById,
  updateArticle,
} from "@/lib/server/briefs/queries";
import { BriefArticleWriteInput } from "@/lib/server/briefs/types";

export const runtime = "nodejs";

function revalidateArticle(slug: string, categorySlug: string) {
  revalidatePath("/briefs");
  revalidatePath(`/briefs/${slug}`);
  revalidatePath(`/briefs/category/${categorySlug}`);
  revalidatePath("/briefs/feed.xml");
  revalidatePath("/sitemap.xml");
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const limited = burstGuard(request, "briefs-studio-get", 40);
  if (limited) return limited;
  const caller = await identifyCaller(request);
  const access = await requireBriefsEditor(caller.userId);
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }
  const { id } = await context.params;
  const result = await getArticleById(id);
  if (result.ok === false) return briefsErrorResponse(result);
  return NextResponse.json(result);
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const limited = burstGuard(request, "briefs-studio-patch", 30);
  if (limited) return limited;
  const caller = await identifyCaller(request);
  const access = await requireBriefsEditor(caller.userId);
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }
  const { id } = await context.params;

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

  const result = await updateArticle(id, caller.userId!, parsed.data);
  if (result.ok === false) return briefsErrorResponse(result);
  revalidateArticle(result.article.slug, result.article.category_slug);
  return NextResponse.json(result);
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const limited = burstGuard(request, "briefs-studio-delete", 20);
  if (limited) return limited;
  const caller = await identifyCaller(request);
  const access = await requireBriefsEditor(caller.userId);
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }
  const { id } = await context.params;
  const existing = await getArticleById(id);
  const result = await deleteArticle(id);
  if (result.ok === false) return briefsErrorResponse(result);
  if (existing.ok === true) {
    revalidateArticle(existing.article.slug, existing.article.category_slug);
  } else {
    revalidatePath("/briefs");
  }
  return NextResponse.json(result);
}
