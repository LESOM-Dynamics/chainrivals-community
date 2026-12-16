import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48) || "org";
}

/**
 * The workspace a user is working in, for every feature (connectors, compute, intel, lab, cases):
 * the team they switched to (profiles.active_org_id, ChainRivals Cloud) while they still belong to
 * it, otherwise their personal workspace. Community databases have no active_org_id column, so
 * the lookup fails quietly there and the personal workspace is used, as before.
 */
export async function activeOrgId(userId: string, email?: string | null): Promise<string | null> {
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  const { data: profile, error } = await admin.from("profiles").select("active_org_id").eq("id", userId).maybeSingle();
  const chosen = !error ? ((profile as { active_org_id?: string | null } | null)?.active_org_id ?? null) : null;
  if (chosen) {
    const { data: member } = await admin
      .from("organization_members")
      .select("org_id")
      .eq("org_id", chosen)
      .eq("user_id", userId)
      .maybeSingle();
    if (member?.org_id) return member.org_id as string;
  }
  return ensurePersonalOrg(userId, email);
}

/** Ensure the user has a personal organization; return its id. */
export async function ensurePersonalOrg(userId: string, email?: string | null): Promise<string | null> {
  const admin = getSupabaseAdmin();
  if (!admin) return null;

  const { data: membership } = await admin
    .from("organization_members")
    .select("org_id")
    .eq("user_id", userId)
    .eq("role", "owner")
    .limit(1)
    .maybeSingle();
  if (membership?.org_id) return membership.org_id as string;

  const base = slugify(email?.split("@")[0] || `user-${userId.slice(0, 8)}`);
  const slug = `${base}-${userId.slice(0, 8)}`;
  const name = email ? `${email.split("@")[0]}'s workspace` : "Personal workspace";

  const { data: org, error } = await admin
    .from("organizations")
    .insert({ name, slug })
    .select("id")
    .single();
  if (error || !org) {
    console.error("Failed to create personal org", error);
    return null;
  }

  const { error: memberError } = await admin.from("organization_members").insert({
    org_id: org.id,
    user_id: userId,
    role: "owner",
  });
  if (memberError) {
    console.error("Failed to add org owner", memberError);
    return null;
  }
  return org.id as string;
}

export async function userOrgRole(userId: string, orgId: string): Promise<"owner" | "admin" | "member" | null> {
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  const { data } = await admin
    .from("organization_members")
    .select("role")
    .eq("user_id", userId)
    .eq("org_id", orgId)
    .maybeSingle();
  return (data?.role as "owner" | "admin" | "member" | undefined) || null;
}

export async function isOrgAdmin(userId: string, orgId: string): Promise<boolean> {
  const role = await userOrgRole(userId, orgId);
  return role === "owner" || role === "admin";
}

/** Platform/system connectors: any org owner may manage (single-tenant product). */
export async function canManageSystemConnectors(userId: string): Promise<boolean> {
  const admin = getSupabaseAdmin();
  if (!admin) return false;
  const { data } = await admin
    .from("organization_members")
    .select("role")
    .eq("user_id", userId)
    .eq("role", "owner")
    .limit(1)
    .maybeSingle();
  return Boolean(data);
}
