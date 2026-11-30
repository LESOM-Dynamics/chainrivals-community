/**
 * ChainRivals editions (open-core).
 *
 * - "community": WatchTower (scanner, Threat Monitor, Exploit Intel, Security Lab,
 *   connectors). Open source (AGPL-3.0) and self-hostable.
 * - "cloud": ChainRivals-managed hosting. Adds the closed-source Investigator module
 *   (src/ee/**, commercial license). Never self-hostable.
 *
 * The edition flag only controls UI and routing. It is NOT a security boundary:
 * Community builds do not contain Investigator code at all (see
 * scripts/export-community.mjs), and Cloud enforces paid entitlement server-side
 * in src/ee/investigator/server/access.ts.
 *
 * Client-safe: only reads NEXT_PUBLIC_* values (inlined at build time).
 */

export type Edition = "community" | "cloud";

const DEFAULT_CLOUD_URL = "https://chain-rival-checker.vercel.app";

export function getEdition(): Edition {
  const raw = (process.env.NEXT_PUBLIC_CHAINRIVALS_EDITION || "").trim().toLowerCase();
  return raw === "cloud" ? "cloud" : "community";
}

export function isCloudEdition(): boolean {
  return getEdition() === "cloud";
}

/** True when this build ships the Investigator module (Cloud only). */
export function isInvestigatorBundled(): boolean {
  return isCloudEdition();
}

/** Base URL of ChainRivals Cloud (used by self-hosted installs to escalate incidents). */
export function cloudBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_CHAINRIVALS_CLOUD_URL || DEFAULT_CLOUD_URL).replace(/\/$/, "");
}

/** Where to send people who need Investigator access (pricing / sales / retainer intake). */
export function investigatorSalesUrl(source: string): string {
  const base = process.env.NEXT_PUBLIC_INVESTIGATOR_SALES_URL || `${cloudBaseUrl()}/investigator`;
  const url = new URL(base);
  url.searchParams.set("utm_source", getEdition() === "community" ? "self_hosted" : "cloud");
  url.searchParams.set("utm_medium", "product");
  url.searchParams.set("utm_campaign", source);
  return url.toString();
}

/**
 * Escalation target for a WatchTower alert.
 * Cloud: opens a new Investigator case in-app.
 * Community: hands off to ChainRivals Cloud with the alert context so a case can be opened there.
 */
export function investigatorEscalationHref(params: Record<string, string>): { href: string; external: boolean } {
  const query = new URLSearchParams(params).toString();
  if (isInvestigatorBundled()) return { href: `/investigator/new?${query}`, external: false };
  return { href: `${cloudBaseUrl()}/investigator/new?${query}&utm_source=self_hosted&utm_campaign=watchtower_escalation`, external: true };
}
