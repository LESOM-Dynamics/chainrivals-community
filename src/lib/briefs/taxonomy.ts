export const BRIEF_CONFIDENCES = [
  "verified",
  "reported",
  "analysis",
  "opinion",
  "announcement",
] as const;

export const BRIEF_STATUSES = ["draft", "published", "archived"] as const;

export const BRIEF_CTA_PRODUCTS = [
  "watchtower",
  "investigator",
  "scanner",
  "none",
] as const;

export const BRIEF_CATEGORY_SLUGS = [
  "security-briefings",
  "threat-intelligence",
  "exploit-breakdown",
  "security-research",
  "ecosystem-watch",
  "security-guides",
  "chainrivals-updates",
] as const;

export type BriefConfidence = (typeof BRIEF_CONFIDENCES)[number];
export type BriefStatus = (typeof BRIEF_STATUSES)[number];
export type BriefCtaProduct = (typeof BRIEF_CTA_PRODUCTS)[number];
export type BriefCategorySlug = (typeof BRIEF_CATEGORY_SLUGS)[number];
