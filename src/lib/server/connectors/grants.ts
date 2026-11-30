import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import type { ModuleId } from "./types";

export async function setGrants(
  installationId: string,
  grants: Array<{ moduleId: ModuleId; capabilities: string[] }>,
): Promise<{ ok: boolean; error?: string }> {
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: "Database is not configured." };

  const { error: delError } = await admin.from("connector_grants").delete().eq("installation_id", installationId);
  if (delError) return { ok: false, error: delError.message };

  if (grants.length === 0) return { ok: true };
  const rows = grants.map((g) => ({
    installation_id: installationId,
    module_id: g.moduleId,
    capabilities: g.capabilities,
  }));
  const { error } = await admin.from("connector_grants").insert(rows);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function listGrants(installationId: string): Promise<Array<{ moduleId: ModuleId; capabilities: string[] }>> {
  const admin = getSupabaseAdmin();
  if (!admin) return [];
  const { data } = await admin.from("connector_grants").select("module_id, capabilities").eq("installation_id", installationId);
  return (data || []).map((row) => ({
    moduleId: row.module_id as ModuleId,
    capabilities: (row.capabilities as string[]) || [],
  }));
}

/** True when an installation is granted to module with at least one of the required capabilities. */
export async function hasGrant(
  installationId: string,
  moduleId: ModuleId,
  capability?: string,
): Promise<boolean> {
  const grants = await listGrants(installationId);
  const match = grants.find((g) => g.moduleId === moduleId);
  if (!match) return false;
  if (!capability) return true;
  return match.capabilities.includes(capability) || match.capabilities.includes("*");
}
