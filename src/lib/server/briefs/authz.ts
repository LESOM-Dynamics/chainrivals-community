import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

export type BriefsPlatformRole = "editor" | "admin";

function adminEmails(): Set<string> {
  const raw = process.env.BRIEFS_ADMIN_EMAILS || "";
  return new Set(
    raw
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );
}

/** Resolve whether a signed-in user may manage Signal content. */
export async function resolveBriefsEditorAccess(
  userId: string,
): Promise<{ ok: true; role: BriefsPlatformRole; email: string | null } | { ok: false }> {
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false };

  let email: string | null = null;
  try {
    const { data: userData } = await admin.auth.admin.getUserById(userId);
    email = userData?.user?.email?.toLowerCase() ?? null;
  } catch {
    /* ignore auth admin lookup failures */
  }

  const { data: profile } = await admin
    .from("profiles")
    .select("platform_role, email")
    .eq("id", userId)
    .maybeSingle();

  const role = profile?.platform_role as BriefsPlatformRole | null | undefined;
  if (role === "editor" || role === "admin") {
    return { ok: true, role, email: email || profile?.email || null };
  }

  const allow = adminEmails();
  const profileEmail = (profile?.email as string | null)?.toLowerCase() ?? null;
  if ((email && allow.has(email)) || (profileEmail && allow.has(profileEmail))) {
    return { ok: true, role: "admin", email: email || profileEmail };
  }

  return { ok: false };
}

export async function requireBriefsEditor(userId: string | null) {
  if (!userId) return { ok: false as const, status: 401 as const, error: "Sign in required." };
  const access = await resolveBriefsEditorAccess(userId);
  if (!access.ok) {
    return { ok: false as const, status: 403 as const, error: "Editor access required." };
  }
  return { ok: true as const, role: access.role, email: access.email };
}
