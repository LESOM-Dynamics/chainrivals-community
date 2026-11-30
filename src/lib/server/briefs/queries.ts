import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { readingTimeMinutes } from "./readingTime";
import type {
  BriefArticle,
  BriefArticleWrite,
  BriefCategory,
  BriefStatus,
  BriefSubscriber,
} from "./types";

export type ResultErr = { ok: false; error: string; status?: number };
export type Result<T> = { ok: true } & T | ResultErr;

export function briefsFailResponse(err: ResultErr) {
  return { error: err.error, status: err.status || 500 };
}

function adminOrErr():
  | { ok: true; admin: NonNullable<ReturnType<typeof getSupabaseAdmin>> }
  | ResultErr {
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: "Database unavailable.", status: 503 };
  return { ok: true, admin };
}

function asErr(gate: ResultErr): ResultErr {
  return { ok: false, error: gate.error, status: gate.status };
}

function normalizeTags(tags: string[] | null | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags || []) {
    const t = raw
      .trim()
      .toLowerCase()
      .replace(/\s+/g, "-")
      .replace(/[^a-z0-9-]/g, "")
      .slice(0, 40);
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

function mapArticle(row: Record<string, unknown>): BriefArticle {
  return {
    id: String(row.id),
    slug: String(row.slug),
    title: String(row.title),
    subtitle: (row.subtitle as string | null) ?? null,
    excerpt: String(row.excerpt ?? ""),
    body_md: String(row.body_md ?? ""),
    status: row.status as BriefStatus,
    category_slug: String(row.category_slug),
    author_name: String(row.author_name ?? "ChainRivals"),
    author_bio: (row.author_bio as string | null) ?? null,
    confidence: row.confidence as BriefArticle["confidence"],
    featured: Boolean(row.featured),
    breaking: Boolean(row.breaking),
    hero_image_url: (row.hero_image_url as string | null) ?? null,
    hero_alt: (row.hero_alt as string | null) ?? null,
    seo_title: (row.seo_title as string | null) ?? null,
    seo_description: (row.seo_description as string | null) ?? null,
    canonical_url: (row.canonical_url as string | null) ?? null,
    published_at: (row.published_at as string | null) ?? null,
    reading_time_min: Number(row.reading_time_min ?? 1),
    tags: Array.isArray(row.tags) ? (row.tags as string[]) : [],
    view_count: Number(row.view_count ?? 0),
    cta_clicks: Number(row.cta_clicks ?? 0),
    cta_product: row.cta_product as BriefArticle["cta_product"],
    cta_label: (row.cta_label as string | null) ?? null,
    cta_href: (row.cta_href as string | null) ?? null,
    created_by: (row.created_by as string | null) ?? null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export async function listCategories(): Promise<Result<{ categories: BriefCategory[] }>> {
  const gate = adminOrErr();
  if (gate.ok === false) return asErr(gate);
  const { data, error } = await gate.admin
    .from("briefs_categories")
    .select("slug, name, description, sort_order")
    .order("sort_order", { ascending: true });
  if (error) return { ok: false, error: error.message, status: 503 };
  return {
    ok: true,
    categories: (data || []).map((c) => ({
      slug: c.slug,
      name: c.name,
      description: c.description || "",
      sort_order: c.sort_order,
    })),
  };
}

export async function getCategory(slug: string): Promise<Result<{ category: BriefCategory }>> {
  const gate = adminOrErr();
  if (gate.ok === false) return asErr(gate);
  const { data, error } = await gate.admin
    .from("briefs_categories")
    .select("slug, name, description, sort_order")
    .eq("slug", slug)
    .maybeSingle();
  if (error) return { ok: false, error: error.message, status: 503 };
  if (!data) return { ok: false, error: "Category not found.", status: 404 };
  return {
    ok: true,
    category: {
      slug: data.slug,
      name: data.name,
      description: data.description || "",
      sort_order: data.sort_order,
    },
  };
}

export interface ListArticlesOpts {
  status?: BriefStatus | "any";
  category?: string;
  tag?: string;
  q?: string;
  featured?: boolean;
  limit?: number;
  offset?: number;
}

export async function listArticles(opts: ListArticlesOpts = {}): Promise<Result<{ articles: BriefArticle[]; total: number }>> {
  const gate = adminOrErr();
  if (gate.ok === false) return asErr(gate);
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100);
  const offset = Math.max(opts.offset ?? 0, 0);
  const status = opts.status ?? "published";

  let query = gate.admin
    .from("briefs_articles")
    .select("*", { count: "exact" })
    .order("published_at", { ascending: false, nullsFirst: false })
    .order("updated_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (status !== "any") query = query.eq("status", status);
  if (opts.category) query = query.eq("category_slug", opts.category);
  if (opts.tag) query = query.contains("tags", [opts.tag.toLowerCase()]);
  if (opts.featured) query = query.eq("featured", true);
  if (opts.q) {
    const q = opts.q.replace(/[%_,]/g, " ").trim();
    if (q) query = query.or(`title.ilike.%${q}%,excerpt.ilike.%${q}%`);
  }

  const { data, error, count } = await query;
  if (error) return { ok: false, error: error.message, status: 503 };
  return {
    ok: true,
    articles: (data || []).map((row) => mapArticle(row as Record<string, unknown>)),
    total: count ?? 0,
  };
}

export async function getArticleBySlug(
  slug: string,
  opts: { includeDrafts?: boolean } = {},
): Promise<Result<{ article: BriefArticle }>> {
  const gate = adminOrErr();
  if (gate.ok === false) return asErr(gate);
  let query = gate.admin.from("briefs_articles").select("*").eq("slug", slug);
  if (!opts.includeDrafts) query = query.eq("status", "published");
  const { data, error } = await query.maybeSingle();
  if (error) return { ok: false, error: error.message, status: 503 };
  if (!data) return { ok: false, error: "Article not found.", status: 404 };
  return { ok: true, article: mapArticle(data as Record<string, unknown>) };
}

export async function getArticleById(id: string): Promise<Result<{ article: BriefArticle }>> {
  const gate = adminOrErr();
  if (gate.ok === false) return asErr(gate);
  const { data, error } = await gate.admin.from("briefs_articles").select("*").eq("id", id).maybeSingle();
  if (error) return { ok: false, error: error.message, status: 503 };
  if (!data) return { ok: false, error: "Article not found.", status: 404 };
  return { ok: true, article: mapArticle(data as Record<string, unknown>) };
}

export async function listRelated(
  article: BriefArticle,
  limit = 3,
): Promise<Result<{ articles: BriefArticle[] }>> {
  const gate = adminOrErr();
  if (gate.ok === false) return asErr(gate);
  const { data, error } = await gate.admin
    .from("briefs_articles")
    .select("*")
    .eq("status", "published")
    .eq("category_slug", article.category_slug)
    .neq("id", article.id)
    .order("published_at", { ascending: false })
    .limit(limit);
  if (error) return { ok: false, error: error.message, status: 503 };
  return {
    ok: true,
    articles: (data || []).map((row) => mapArticle(row as Record<string, unknown>)),
  };
}

function writePayload(input: BriefArticleWrite, userId: string | null, existing?: BriefArticle) {
  const tags = normalizeTags(input.tags);
  const reading_time_min = readingTimeMinutes(input.body_md || "");
  const publishing = input.status === "published";
  const published_at =
    publishing
      ? existing?.published_at || new Date().toISOString()
      : existing?.status === "published" && input.status !== "published"
        ? existing.published_at
        : null;

  return {
    slug: input.slug,
    title: input.title,
    subtitle: input.subtitle ?? null,
    excerpt: input.excerpt || "",
    body_md: input.body_md || "",
    status: input.status,
    category_slug: input.category_slug,
    author_name: input.author_name,
    author_bio: input.author_bio ?? null,
    confidence: input.confidence,
    featured: input.featured,
    breaking: input.breaking,
    hero_image_url: input.hero_image_url || null,
    hero_alt: input.hero_alt ?? null,
    seo_title: input.seo_title ?? null,
    seo_description: input.seo_description ?? null,
    canonical_url: input.canonical_url || null,
    published_at,
    reading_time_min,
    tags,
    cta_product: input.cta_product,
    cta_label: input.cta_label ?? null,
    cta_href: input.cta_href ?? null,
    created_by: existing?.created_by ?? userId,
    updated_at: new Date().toISOString(),
  };
}

export async function createArticle(
  userId: string,
  input: BriefArticleWrite,
): Promise<Result<{ article: BriefArticle }>> {
  const gate = adminOrErr();
  if (gate.ok === false) return asErr(gate);
  const payload = writePayload(input, userId);
  const { data, error } = await gate.admin.from("briefs_articles").insert(payload).select("*").single();
  if (error) {
    if (error.code === "23505") return { ok: false, error: "Slug already exists.", status: 409 };
    return { ok: false, error: error.message, status: 500 };
  }
  return { ok: true, article: mapArticle(data as Record<string, unknown>) };
}

export async function updateArticle(
  id: string,
  userId: string,
  input: BriefArticleWrite,
): Promise<Result<{ article: BriefArticle }>> {
  const existing = await getArticleById(id);
  if (!existing.ok) return existing;
  const gate = adminOrErr();
  if (gate.ok === false) return asErr(gate);
  const payload = writePayload(input, userId, existing.article);
  const { data, error } = await gate.admin
    .from("briefs_articles")
    .update(payload)
    .eq("id", id)
    .select("*")
    .single();
  if (error) {
    if (error.code === "23505") return { ok: false, error: "Slug already exists.", status: 409 };
    return { ok: false, error: error.message, status: 500 };
  }
  return { ok: true, article: mapArticle(data as Record<string, unknown>) };
}

export async function deleteArticle(id: string): Promise<Result<{ deleted: true }>> {
  const gate = adminOrErr();
  if (gate.ok === false) return asErr(gate);
  const { error } = await gate.admin.from("briefs_articles").delete().eq("id", id);
  if (error) return { ok: false, error: error.message, status: 500 };
  return { ok: true, deleted: true };
}

export async function incrementHit(
  slug: string,
  kind: "view" | "cta",
): Promise<Result<{ bumped: true }>> {
  const gate = adminOrErr();
  if (gate.ok === false) return asErr(gate);
  const col = kind === "view" ? "view_count" : "cta_clicks";
  const { data, error } = await gate.admin
    .from("briefs_articles")
    .select(col)
    .eq("slug", slug)
    .eq("status", "published")
    .maybeSingle();
  if (error) return { ok: false, error: error.message, status: 503 };
  if (!data) return { ok: false, error: "Article not found.", status: 404 };
  const next = Number((data as Record<string, number>)[col] ?? 0) + 1;
  const { error: upErr } = await gate.admin
    .from("briefs_articles")
    .update({ [col]: next })
    .eq("slug", slug);
  if (upErr) return { ok: false, error: upErr.message, status: 500 };
  return { ok: true, bumped: true };
}

export async function studioMetrics(): Promise<
  Result<{
    published: number;
    drafts: number;
    totalViews: number;
    totalCtaClicks: number;
    activeSubscribers: number;
    topArticles: Array<{ slug: string; title: string; view_count: number }>;
  }>
> {
  const gate = adminOrErr();
  if (gate.ok === false) return asErr(gate);
  const [published, drafts, articles, subs] = await Promise.all([
    gate.admin.from("briefs_articles").select("id", { count: "exact", head: true }).eq("status", "published"),
    gate.admin.from("briefs_articles").select("id", { count: "exact", head: true }).eq("status", "draft"),
    gate.admin
      .from("briefs_articles")
      .select("slug, title, view_count, cta_clicks")
      .eq("status", "published")
      .order("view_count", { ascending: false })
      .limit(5),
    gate.admin.from("briefs_subscribers").select("id", { count: "exact", head: true }).eq("status", "active"),
  ]);
  if (published.error || drafts.error || articles.error || subs.error) {
    return {
      ok: false,
      error:
        published.error?.message ||
        drafts.error?.message ||
        articles.error?.message ||
        subs.error?.message ||
        "Metrics failed.",
      status: 503,
    };
  }
  const rows = articles.data || [];
  const totalViews = rows.reduce((s, r) => s + Number(r.view_count || 0), 0);
  // For totals across all published, do a second lightweight fetch of counters only
  const { data: allCounters } = await gate.admin
    .from("briefs_articles")
    .select("view_count, cta_clicks")
    .eq("status", "published");
  const totalViewsAll = (allCounters || []).reduce((s, r) => s + Number(r.view_count || 0), 0);
  const totalCta = (allCounters || []).reduce((s, r) => s + Number(r.cta_clicks || 0), 0);
  return {
    ok: true,
    published: published.count ?? 0,
    drafts: drafts.count ?? 0,
    totalViews: totalViewsAll || totalViews,
    totalCtaClicks: totalCta,
    activeSubscribers: subs.count ?? 0,
    topArticles: rows.map((r) => ({
      slug: r.slug,
      title: r.title,
      view_count: Number(r.view_count || 0),
    })),
  };
}

export async function listSubscribers(limit = 100): Promise<Result<{ subscribers: BriefSubscriber[] }>> {
  const gate = adminOrErr();
  if (gate.ok === false) return asErr(gate);
  const { data, error } = await gate.admin
    .from("briefs_subscribers")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(Math.min(limit, 500));
  if (error) return { ok: false, error: error.message, status: 503 };
  return {
    ok: true,
    subscribers: (data || []).map((row) => ({
      id: row.id,
      email: row.email,
      status: row.status,
      confirm_token: row.confirm_token,
      unsubscribe_token: row.unsubscribe_token,
      confirmed_at: row.confirmed_at,
      source: row.source,
      created_at: row.created_at,
    })),
  };
}

export async function listPublishedSlugs(): Promise<Result<{ articles: Array<{ slug: string; updated_at: string; published_at: string | null }> }>> {
  const gate = adminOrErr();
  if (gate.ok === false) return asErr(gate);
  const { data, error } = await gate.admin
    .from("briefs_articles")
    .select("slug, updated_at, published_at")
    .eq("status", "published")
    .order("published_at", { ascending: false });
  if (error) return { ok: false, error: error.message, status: 503 };
  return { ok: true, articles: data || [] };
}
