import Link from "next/link";
import { notFound } from "next/navigation";
import { ArticleBody } from "@/components/briefs/ArticleBody";
import { ArticleCard } from "@/components/briefs/ArticleCard";
import { ConfidenceBadge } from "@/components/briefs/ConfidenceBadge";
import { CtaBlock } from "@/components/briefs/CtaBlock";
import { HitTracker } from "@/components/briefs/HitTracker";
import { ShareLinks } from "@/components/briefs/ShareLinks";
import { SubscribeForm } from "@/components/briefs/SubscribeForm";
import { resolveArticleCta } from "@/lib/server/briefs/cta";
import { extractHeadings } from "@/lib/server/briefs/readingTime";
import {
  getArticleBySlug,
  getCategory,
  listRelated,
} from "@/lib/server/briefs/queries";
import { articleJsonLd, articleMetadata, breadcrumbJsonLd } from "@/lib/server/briefs/seo";
import { absoluteUrl } from "@/lib/server/briefs/siteUrl";

export const revalidate = 3600;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const result = await getArticleBySlug(slug);
  if (!result.ok) return { title: "Article not found" };
  return articleMetadata(result.article);
}

function formatDate(iso: string | null) {
  if (!iso) return "";
  return new Intl.DateTimeFormat("en", {
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(new Date(iso));
}

export default async function BriefArticlePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const result = await getArticleBySlug(slug);
  if (!result.ok) notFound();
  const article = result.article;
  const [cat, related] = await Promise.all([
    getCategory(article.category_slug),
    listRelated(article, 3),
  ]);
  const categoryName = cat.ok ? cat.category.name : article.category_slug;
  const cta = resolveArticleCta(article);
  const toc = article.reading_time_min >= 6 ? extractHeadings(article.body_md) : [];
  const url = absoluteUrl(`/briefs/${article.slug}`);

  const jsonLd = articleJsonLd(article, categoryName);
  const crumbs = breadcrumbJsonLd([
    { name: "Signal", path: "/briefs" },
    { name: categoryName, path: `/briefs/category/${article.category_slug}` },
    { name: article.title, path: `/briefs/${article.slug}` },
  ]);

  return (
    <div className="px-[var(--page-gutter)] py-10 md:py-14">
      <HitTracker slug={article.slug} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(crumbs) }} />

      <article className="mx-auto max-w-content">
        <nav className="text-xs text-muted-foreground" aria-label="Breadcrumb">
          <Link href="/briefs" className="hover:text-foreground">
            Signal
          </Link>
          <span className="mx-1.5">/</span>
          <Link href={`/briefs/category/${article.category_slug}`} className="hover:text-foreground">
            {categoryName}
          </Link>
        </nav>

        <header className="mt-6 max-w-3xl">
          <div className="flex flex-wrap items-center gap-2">
            {article.breaking ? (
              <span className="text-[11px] font-semibold uppercase tracking-wider text-red-400">Breaking</span>
            ) : null}
            <ConfidenceBadge confidence={article.confidence} />
          </div>
          <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-foreground md:text-4xl">
            {article.title}
          </h1>
          {article.subtitle ? (
            <p className="mt-3 text-lg text-muted-foreground">{article.subtitle}</p>
          ) : null}
          <p className="mt-4 text-sm text-muted-foreground">
            {article.author_name}
            {article.published_at ? ` · ${formatDate(article.published_at)}` : ""}
            {` · ${article.reading_time_min} min read`}
          </p>
          {article.tags.length > 0 ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {article.tags.map((tag) => (
                <Link
                  key={tag}
                  href={`/briefs?q=${encodeURIComponent(tag)}`}
                  className="rounded border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
                >
                  #{tag}
                </Link>
              ))}
            </div>
          ) : null}
        </header>

        {article.hero_image_url ? (
          <div className="mt-8 overflow-hidden border border-border">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={article.hero_image_url}
              alt={article.hero_alt || article.title}
              className="max-h-[420px] w-full object-cover"
            />
          </div>
        ) : null}

        <div className="mt-10 grid gap-10 lg:grid-cols-[minmax(0,1fr)_220px]">
          <div className="min-w-0 max-w-3xl">
            <ArticleBody markdown={article.body_md} />
            {cta ? <CtaBlock slug={article.slug} label={cta.label} href={cta.href} /> : null}
            <div className="mt-8">
              <ShareLinks url={url} title={article.title} />
            </div>
          </div>
          <aside className="space-y-8 lg:pt-1">
            {toc.length > 0 ? (
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  On this page
                </p>
                <ul className="mt-3 space-y-2 text-sm">
                  {toc.map((h) => (
                    <li key={h.id} className={h.level === 3 ? "pl-3" : undefined}>
                      <a href={`#${h.id}`} className="text-muted-foreground hover:text-foreground">
                        {h.text}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div className="border border-border bg-foreground/[0.02] p-4">
              <p className="text-sm font-semibold text-foreground">Get Signal updates</p>
              <div className="mt-3">
                <SubscribeForm source={`article:${article.slug}`} />
              </div>
            </div>
          </aside>
        </div>

        {related.ok && related.articles.length > 0 ? (
          <section className="mt-16 border-t border-border pt-10">
            <h2 className="font-display text-xl font-semibold">Related</h2>
            <div className="mt-4">
              {related.articles.map((a) => (
                <ArticleCard key={a.id} article={a} categoryName={categoryName} />
              ))}
            </div>
          </section>
        ) : null}
      </article>
    </div>
  );
}
