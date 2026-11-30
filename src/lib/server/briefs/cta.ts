import type { BriefCategorySlug, BriefCtaProduct } from "@/lib/briefs/taxonomy";

export interface CtaDefaults {
  product: BriefCtaProduct;
  label: string;
  href: string;
}

const DEFAULTS: Record<BriefCategorySlug, CtaDefaults> = {
  "security-briefings": {
    product: "watchtower",
    label: "Monitor threats with WatchTower",
    href: "/monitor",
  },
  "threat-intelligence": {
    product: "watchtower",
    label: "Open Threat Monitor",
    href: "/monitor",
  },
  "exploit-breakdown": {
    product: "investigator",
    label: "Investigate with Investigator",
    href: "/investigator",
  },
  "security-research": {
    product: "investigator",
    label: "Open Investigator Module",
    href: "/investigator",
  },
  "ecosystem-watch": {
    product: "watchtower",
    label: "Explore Exploit Intel",
    href: "/intel",
  },
  "security-guides": {
    product: "scanner",
    label: "Scan a contract with ChainRivals",
    href: "/",
  },
  "chainrivals-updates": {
    product: "watchtower",
    label: "Explore ChainRivals",
    href: "/monitor",
  },
};

export function defaultCtaForCategory(categorySlug: string): CtaDefaults {
  return (
    DEFAULTS[categorySlug as BriefCategorySlug] ?? {
      product: "scanner",
      label: "Open ChainRivals",
      href: "/",
    }
  );
}

/** Append lightweight attribution params without duplicating existing query keys. */
export function withBriefsUtm(href: string, slug: string, content = "inline-cta"): string {
  try {
    const absolute = href.startsWith("http://") || href.startsWith("https://");
    const base = absolute ? new URL(href) : new URL(href, "https://chainrivals.local");
    if (!base.searchParams.has("utm_source")) base.searchParams.set("utm_source", "briefs");
    if (!base.searchParams.has("utm_campaign")) base.searchParams.set("utm_campaign", slug);
    if (!base.searchParams.has("utm_content")) base.searchParams.set("utm_content", content);
    if (absolute) return base.toString();
    return `${base.pathname}${base.search}${base.hash}`;
  } catch {
    return href;
  }
}

export function resolveArticleCta(article: {
  category_slug: string;
  slug: string;
  cta_product: BriefCtaProduct;
  cta_label: string | null;
  cta_href: string | null;
}): { product: BriefCtaProduct; label: string; href: string } {
  const defaults = defaultCtaForCategory(article.category_slug);
  const product = article.cta_product === "none" ? defaults.product : article.cta_product;
  const href = article.cta_href || defaults.href;
  const label = article.cta_label || defaults.label;
  return {
    product,
    label,
    href: withBriefsUtm(href, article.slug),
  };
}
