/**
 * Platform administrators (people who run this ChainRivals deployment).
 *
 * An account is a platform admin when its profile has platform_role = 'admin',
 * or its email is listed in CHAINRIVALS_ADMIN_EMAILS (bootstrap for the first admin).
 * Used by the Cloud admin console and shown to the UI so it can offer an Admin link.
 */
export function adminEmailAllowlist(): Set<string> {
  return new Set(
    (process.env.CHAINRIVALS_ADMIN_EMAILS || "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function isPlatformAdmin(input: { role?: string | null; email?: string | null }): boolean {
  if (input.role === "admin") return true;
  const email = input.email?.trim().toLowerCase();
  return Boolean(email && adminEmailAllowlist().has(email));
}
