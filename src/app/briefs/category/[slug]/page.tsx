import Link from "next/link";
import { notFound } from "next/navigation";
import { ArticleCard } from "@/components/briefs/ArticleCard";
import { SubscribeForm } from "@/components/briefs/SubscribeForm";
import { getCategory, listArticles } from "@/lib/server/briefs/queries";
import { breadcrumbJsonLd, categoryMetadata } from "@/lib/server/briefs/seo";

export const revalidate = 3600;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const result = await getCategory(slug);
  if (!result.ok) return { title: "Category not found" };
  return categoryMetadata(result.category);
}

export default async function BriefCategoryPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const cat = await getCategory(slug);
  if (!cat.ok) notFound();
  const list = await listArticles({ status: "published", category: slug, limit: 40 });
  const articles = list.ok ? list.articles : [];
  const crumbs = breadcrumbJsonLd([
    { name: "Signal", path: "/briefs" },
    { name: cat.category.name, path: `/briefs/category/${slug}` },
  ]);

  return (
    <div className="px-[var(--page-gutter)] py-10 md:py-14">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(crumbs) }} />
      <div className="mx-auto max-w-content">
        <nav className="text-xs text-muted-foreground">
          <Link href="/briefs" className="hover:text-foreground">
            Signal
          </Link>
          <span className="mx-1.5">/</span>
          <span>{cat.category.name}</span>
        </nav>
        <header className="mt-6 max-w-2xl">
          <h1 className="font-display text-3xl font-semibold tracking-tight">{cat.category.name}</h1>
          <p className="mt-3 text-muted-foreground">{cat.category.description}</p>
        </header>
        <section className="mt-10">
          {articles.length === 0 ? (
            <p className="py-12 text-sm text-muted-foreground">No published articles in this category yet.</p>
          ) : (
            articles.map((article) => (
              <ArticleCard key={article.id} article={article} categoryName={cat.category.name} />
            ))
          )}
        </section>
        <section id="subscribe" className="mt-14 border border-border px-5 py-8">
          <h2 className="font-display text-lg font-semibold">Subscribe to Signal</h2>
          <div className="mt-4 max-w-xl">
            <SubscribeForm source={`category:${slug}`} />
          </div>
        </section>
      </div>
    </div>
  );
}
