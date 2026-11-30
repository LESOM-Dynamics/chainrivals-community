import { afterEach, describe, expect, it, vi } from "vitest";
import { getEdition, investigatorEscalationHref, isInvestigatorBundled, investigatorSalesUrl } from "./edition";

describe("edition", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("defaults to community", () => {
    vi.stubEnv("NEXT_PUBLIC_CHAINRIVALS_EDITION", "");
    expect(getEdition()).toBe("community");
    expect(isInvestigatorBundled()).toBe(false);
  });

  it("treats unknown values as community", () => {
    vi.stubEnv("NEXT_PUBLIC_CHAINRIVALS_EDITION", "enterprise");
    expect(getEdition()).toBe("community");
  });

  it("recognises cloud", () => {
    vi.stubEnv("NEXT_PUBLIC_CHAINRIVALS_EDITION", "Cloud");
    expect(getEdition()).toBe("cloud");
    expect(isInvestigatorBundled()).toBe(true);
  });

  it("escalates in-app on cloud and to ChainRivals Cloud when self-hosted", () => {
    vi.stubEnv("NEXT_PUBLIC_CHAINRIVALS_EDITION", "cloud");
    expect(investigatorEscalationHref({ title: "x" })).toEqual({ href: "/investigator/new?title=x", external: false });

    vi.stubEnv("NEXT_PUBLIC_CHAINRIVALS_EDITION", "community");
    vi.stubEnv("NEXT_PUBLIC_CHAINRIVALS_CLOUD_URL", "https://cloud.example.com/");
    const out = investigatorEscalationHref({ title: "x" });
    expect(out.external).toBe(true);
    expect(out.href.startsWith("https://cloud.example.com/investigator/new?title=x")).toBe(true);
  });

  it("tags sales links with the edition", () => {
    vi.stubEnv("NEXT_PUBLIC_CHAINRIVALS_EDITION", "community");
    vi.stubEnv("NEXT_PUBLIC_INVESTIGATOR_SALES_URL", "https://example.com/contact");
    const url = new URL(investigatorSalesUrl("nav"));
    expect(url.searchParams.get("utm_source")).toBe("self_hosted");
    expect(url.searchParams.get("utm_campaign")).toBe("nav");
  });
});
