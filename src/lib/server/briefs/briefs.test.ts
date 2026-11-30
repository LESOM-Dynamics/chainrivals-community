/** @vitest-environment node */
import { describe, expect, it } from "vitest";
import { defaultCtaForCategory, resolveArticleCta, withBriefsUtm } from "./cta";
import { extractHeadings, readingTimeMinutes } from "./readingTime";
import { BriefArticleWriteInput } from "./types";

describe("briefs reading time", () => {
  it("returns at least 1 minute", () => {
    expect(readingTimeMinutes("hi")).toBe(1);
  });

  it("scales with word count", () => {
    const words = Array.from({ length: 440 }, () => "threat").join(" ");
    expect(readingTimeMinutes(words)).toBe(2);
  });

  it("extracts h2/h3 headings", () => {
    const md = "## One\n\ntext\n\n### Two nested\n\n## Three";
    expect(extractHeadings(md).map((h) => h.id)).toEqual(["one", "two-nested", "three"]);
  });
});

describe("briefs CTA helpers", () => {
  it("maps guide category to scanner defaults", () => {
    expect(defaultCtaForCategory("security-guides").href).toBe("/");
  });

  it("adds utm params to relative hrefs", () => {
    expect(withBriefsUtm("/monitor", "demo-slug")).toContain("utm_source=briefs");
    expect(withBriefsUtm("/monitor", "demo-slug")).toContain("utm_campaign=demo-slug");
  });

  it("resolves explicit overrides", () => {
    const cta = resolveArticleCta({
      category_slug: "security-guides",
      slug: "x",
      cta_product: "investigator",
      cta_label: "Open cases",
      cta_href: "/investigator",
    });
    expect(cta.product).toBe("investigator");
    expect(cta.label).toBe("Open cases");
    expect(cta.href).toContain("/investigator");
  });
});

describe("briefs write schema", () => {
  it("accepts a minimal draft payload", () => {
    const parsed = BriefArticleWriteInput.safeParse({
      slug: "test-article",
      title: "Test article title",
      category_slug: "security-briefings",
      body_md: "## Hello",
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects invalid slugs", () => {
    const parsed = BriefArticleWriteInput.safeParse({
      slug: "Bad Slug",
      title: "Test article title",
      category_slug: "security-briefings",
    });
    expect(parsed.success).toBe(false);
  });
});
