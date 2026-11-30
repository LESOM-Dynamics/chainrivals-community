import { z } from "zod";
import {
  BRIEF_CATEGORY_SLUGS,
  BRIEF_CONFIDENCES,
  BRIEF_CTA_PRODUCTS,
  BRIEF_STATUSES,
  type BriefCategorySlug,
  type BriefConfidence,
  type BriefCtaProduct,
  type BriefStatus,
} from "@/lib/briefs/taxonomy";

export {
  BRIEF_CATEGORY_SLUGS,
  BRIEF_CONFIDENCES,
  BRIEF_CTA_PRODUCTS,
  BRIEF_STATUSES,
};
export type { BriefCategorySlug, BriefConfidence, BriefCtaProduct, BriefStatus };

export interface BriefCategory {
  slug: string;
  name: string;
  description: string;
  sort_order: number;
}

export interface BriefArticle {
  id: string;
  slug: string;
  title: string;
  subtitle: string | null;
  excerpt: string;
  body_md: string;
  status: BriefStatus;
  category_slug: string;
  author_name: string;
  author_bio: string | null;
  confidence: BriefConfidence;
  featured: boolean;
  breaking: boolean;
  hero_image_url: string | null;
  hero_alt: string | null;
  seo_title: string | null;
  seo_description: string | null;
  canonical_url: string | null;
  published_at: string | null;
  reading_time_min: number;
  tags: string[];
  view_count: number;
  cta_clicks: number;
  cta_product: BriefCtaProduct;
  cta_label: string | null;
  cta_href: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface BriefSubscriber {
  id: string;
  email: string;
  status: "pending" | "active" | "unsubscribed";
  confirm_token: string | null;
  unsubscribe_token: string;
  confirmed_at: string | null;
  source: string | null;
  created_at: string;
}

export const BriefArticleWriteInput = z.object({
  slug: z
    .string()
    .min(2)
    .max(120)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must be lowercase kebab-case"),
  title: z.string().min(3).max(200),
  subtitle: z.string().max(300).nullable().optional(),
  excerpt: z.string().max(500).default(""),
  body_md: z.string().default(""),
  status: z.enum(BRIEF_STATUSES).default("draft"),
  category_slug: z.enum(BRIEF_CATEGORY_SLUGS),
  author_name: z.string().min(1).max(120).default("ChainRivals"),
  author_bio: z.string().max(400).nullable().optional(),
  confidence: z.enum(BRIEF_CONFIDENCES).default("analysis"),
  featured: z.boolean().default(false),
  breaking: z.boolean().default(false),
  hero_image_url: z
    .union([z.string().url(), z.literal(""), z.null()])
    .optional()
    .transform((v) => (v ? v : null)),
  hero_alt: z.string().max(200).nullable().optional(),
  seo_title: z.string().max(70).nullable().optional(),
  seo_description: z.string().max(160).nullable().optional(),
  canonical_url: z
    .union([z.string().url(), z.literal(""), z.null()])
    .optional()
    .transform((v) => (v ? v : null)),
  tags: z.array(z.string().min(1).max(40)).max(20).default([]),
  cta_product: z.enum(BRIEF_CTA_PRODUCTS).default("none"),
  cta_label: z.string().max(80).nullable().optional(),
  cta_href: z.string().max(300).nullable().optional(),
});

export type BriefArticleWrite = z.infer<typeof BriefArticleWriteInput>;

export const HitInput = z.object({
  slug: z.string().min(1).max(120),
  kind: z.enum(["view", "cta"]),
});

export const SubscribeInput = z.object({
  email: z.string().email().max(254),
  source: z.string().max(80).optional(),
});
