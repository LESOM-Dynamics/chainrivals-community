import Link from "next/link";
import { ConfidenceBadge } from "./ConfidenceBadge";
import type { BriefConfidence } from "@/lib/briefs/taxonomy";

export interface ArticleCardData {
  id: string;
  slug: string;
  title: string;
  subtitle: string | null;
  excerpt: string;
  category_slug: string;
  author_name: string;
  confidence: BriefConfidence | string;
  breaking: boolean;
  published_at: string | null;
  reading_time_min: number;
}

function formatDate(iso: string | null) {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat("en", {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(new Date(iso));
  } catch {
    return "";
  }
}

export function ArticleCard({
  article,
  categoryName,
  featured = false,
}: {
  article: ArticleCardData;
  categoryName?: string;
  featured?: boolean;
}) {
  return (
    <article className={featured ? "border-b border-border pb-8" : "border-b border-border/70 py-6"}>
      <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
        {article.breaking ? <span className="text-red-400">Breaking</span> : null}
        {categoryName ? <span>{categoryName}</span> : null}
        <ConfidenceBadge confidence={article.confidence} />
      </div>
      <h2 className={`mt-2 font-display font-semibold tracking-tight text-foreground ${featured ? "text-2xl md:text-3xl" : "text-xl"}`}>
        <Link href={`/briefs/${article.slug}`} className="hover:text-primary">
          {article.title}
        </Link>
      </h2>
      {article.subtitle ? (
        <p className="mt-2 text-sm text-muted-foreground md:text-base">{article.subtitle}</p>
      ) : (
        <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{article.excerpt}</p>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        {article.author_name}
        {article.published_at ? ` · ${formatDate(article.published_at)}` : ""}
        {` · ${article.reading_time_min} min read`}
      </p>
    </article>
  );
}
