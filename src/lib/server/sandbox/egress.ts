import type { EgressPolicy } from "./types";

/** Hosts needed to install the Foundry toolchain inside a fresh sandbox. */
export const TOOLCHAIN_DOMAINS = [
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "codeload.github.com",
  "binaries.soliditylang.org",
];

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function allowlist(...domains: Array<string | undefined | null>): EgressPolicy {
  const uniq = [...new Set(domains.filter((d): d is string => Boolean(d)).map((d) => d.toLowerCase()))];
  return uniq.length ? { mode: "allowlist", domains: uniq } : { mode: "deny-all" };
}

export function describeEgress(policy: EgressPolicy): string {
  if (policy.mode === "deny-all") return "deny-all";
  if (policy.mode === "allow-all") return "allow-all";
  return `allowlist(${policy.domains.join(", ")})`;
}

/** True for loopback / RFC1918 / link-local hosts that a cloud sandbox cannot reach. */
export function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase();
  if (!h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (/^127\./.test(h) || h === "::1" || h === "[::1]" || h === "0.0.0.0") return true;
  if (/^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  const m = h.match(/^172\.(\d+)\./);
  return Boolean(m && Number(m[1]) >= 16 && Number(m[1]) <= 31);
}
