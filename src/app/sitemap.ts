import type { MetadataRoute } from "next";
import { listCategories, listPublishedSlugs } from "@/lib/server/briefs/queries";
import { absoluteUrl } from "@/lib/server/briefs/siteUrl";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticPaths = [
    "/",
    "/briefs",
    "/history",
    "/leaderboard",
    "/monitor",
    "/intel",
    "/simulation",
    "/investigator",
    "/connectors",
    "/compute",
  ];

  const entries: MetadataRoute.Sitemap = staticPaths.map((path) => ({
    url: absoluteUrl(path),
    changeFrequency: path === "/briefs" ? "daily" : "weekly",
    priority: path === "/" || path === "/briefs" ? 1 : 0.6,
  }));

  const cats = await listCategories();
  if (cats.ok) {
    for (const c of cats.categories) {
      entries.push({
        url: absoluteUrl(`/briefs/category/${c.slug}`),
        changeFrequency: "weekly",
        priority: 0.7,
      });
    }
  }

  const articles = await listPublishedSlugs();
  if (articles.ok) {
    for (const a of articles.articles) {
      entries.push({
        url: absoluteUrl(`/briefs/${a.slug}`),
        lastModified: a.updated_at || a.published_at || undefined,
        changeFrequency: "weekly",
        priority: 0.8,
      });
    }
  }

  return entries;
}
