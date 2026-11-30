import Link from "next/link";
import { ArticleCard } from "@/components/briefs/ArticleCard";
import { SubscribeForm } from "@/components/briefs/SubscribeForm";
import { listArticles, listCategories } from "@/lib/server/briefs/queries";

export const revalidate = 3600;

export default async function BriefsHomePage({
  searchParams,
}: {
  searchParams?: Promise<{ category?: string; q?: string }>;
}) {
  const params = (await searchParams) || {};
  const category = params.category?.trim() || undefined;
  const q = params.q?.trim() || undefined;

  const [cats, featured, latest] = await Promise.all([
    listCategories(),
    listArticles({ status: "published", featured: true, limit: 1 }),
    listArticles({ status: "published", category, q, limit: 20 }),
  ]);

  const categories = cats.ok ? cats.categories : [];
  const catMap = Object.fromEntries(categories.map((c) => [c.slug, c.name]));
  const featuredArticle =
    featured.ok && featured.articles[0] && !category && !q ? featured.articles[0] : null;
  const articles = latest.ok ? latest.articles.filter((a) => a.id !== featuredArticle?.id) : [];
  const dbUnavailable = !cats.ok || !latest.ok;

  return (
    <div className="px-[var(--page-gutter)] py-10 md:py-14">
      <div className="mx-auto max-w-content">
        <header className="max-w-2xl">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-primary">
            ChainRivals Signal
          </p>
          <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-foreground md:text-4xl">
            Web3 security intelligence
          </h1>
          <p className="mt-3 text-base text-muted-foreground md:text-lg">
            Understand threats, learn from incidents, and take action with WatchTower and Investigator.
          </p>
        </header>

        <form className="mt-8 flex flex-col gap-3 sm:flex-row" method="get">
          <input
            name="q"
            defaultValue={q || ""}
            placeholder="Filter by title…"
            className="min-h-11 flex-1 rounded-lg border border-border bg-foreground/[0.03] px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          />
          <button
            type="submit"
            className="min-h-11 rounded-lg border border-border px-4 text-sm font-semibold hover:bg-foreground/[0.04]"
          >
            Filter
          </button>
        </form>

        <div className="mt-6 flex flex-wrap gap-2">
          <Link
            href="/briefs"
            className={`rounded-md px-3 py-1.5 text-xs font-semibold ${!category ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"}`}
          >
            All
          </Link>
          {categories.map((c) => (
            <Link
              key={c.slug}
              href={`/briefs?category=${c.slug}`}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold ${category === c.slug ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"}`}
            >
              {c.name}
            </Link>
          ))}
        </div>

        {dbUnavailable ? (
          <p className="mt-12 text-sm text-muted-foreground">
            Signal content will appear once the database migration is applied.
          </p>
        ) : null}

        {featuredArticle ? (
          <div className="mt-12">
            <ArticleCard
              article={featuredArticle}
              categoryName={catMap[featuredArticle.category_slug]}
              featured
            />
          </div>
        ) : null}

        <section className="mt-4" aria-label="Latest briefings">
          {articles.length === 0 && !dbUnavailable ? (
            <p className="py-16 text-sm text-muted-foreground">
              No published briefings yet. Check back soon.
            </p>
          ) : (
            articles.map((article) => (
              <ArticleCard
                key={article.id}
                article={article}
                categoryName={catMap[article.category_slug]}
              />
            ))
          )}
        </section>

        <section
          id="subscribe"
          className="mt-16 scroll-mt-24 border border-border bg-foreground/[0.02] px-5 py-8 md:px-8"
        >
          <h2 className="font-display text-xl font-semibold text-foreground">Subscribe to Signal</h2>
          <p className="mt-2 max-w-xl text-sm text-muted-foreground">
            Double opt-in security updates. No digests spam — confirm once, unsubscribe anytime.
          </p>
          <div className="mt-5 max-w-xl">
            <SubscribeForm source="briefs-home" />
          </div>
        </section>

        <section className="mt-12 border-t border-border pt-8">
          <h2 className="text-sm font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            From Signal to action
          </h2>
          <div className="mt-4 flex flex-wrap gap-3 text-sm">
            <Link href="/monitor" className="text-primary hover:underline">
              WatchTower Threat Monitor
            </Link>
            <Link href="/investigator" className="text-primary hover:underline">
              Investigator Module
            </Link>
            <Link href="/" className="text-primary hover:underline">
              Contract Scanner
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
