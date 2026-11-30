import type { Metadata } from "next";
import type { BriefArticle, BriefCategory } from "./types";
import { absoluteUrl } from "./siteUrl";

export function articleMetadata(article: BriefArticle): Metadata {
  const title = article.seo_title || `${article.title} — ChainRivals Signal`;
  const description =
    article.seo_description ||
    article.excerpt ||
    "Web3 security intelligence from ChainRivals Signal.";
  const url = article.canonical_url || absoluteUrl(`/briefs/${article.slug}`);
  const images = article.hero_image_url
    ? [{ url: article.hero_image_url, alt: article.hero_alt || article.title }]
    : undefined;

  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "article",
      title,
      description,
      url,
      images,
      publishedTime: article.published_at || undefined,
      authors: [article.author_name],
      tags: article.tags,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: article.hero_image_url ? [article.hero_image_url] : undefined,
    },
  };
}

export function categoryMetadata(category: BriefCategory): Metadata {
  const title = `${category.name} — ChainRivals Signal`;
  const description = category.description || `Browse ${category.name} on ChainRivals Signal.`;
  const url = absoluteUrl(`/briefs/category/${category.slug}`);
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { type: "website", title, description, url },
    twitter: { card: "summary", title, description },
  };
}

export function articleJsonLd(article: BriefArticle, categoryName?: string) {
  const url = article.canonical_url || absoluteUrl(`/briefs/${article.slug}`);
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: article.title,
    description: article.excerpt || article.seo_description || undefined,
    datePublished: article.published_at || undefined,
    dateModified: article.updated_at,
    author: {
      "@type": "Person",
      name: article.author_name,
    },
    publisher: {
      "@type": "Organization",
      name: "ChainRivals",
      url: absoluteUrl("/"),
    },
    mainEntityOfPage: url,
    image: article.hero_image_url || undefined,
    articleSection: categoryName,
    keywords: article.tags.join(", ") || undefined,
  };
}

export function breadcrumbJsonLd(items: Array<{ name: string; path: string }>) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.name,
      item: absoluteUrl(item.path),
    })),
  };
}

export function organizationJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "ChainRivals",
    url: absoluteUrl("/"),
    description:
      "Web3 security intelligence — WatchTower, Investigator, and ChainRivals Signal.",
  };
}
