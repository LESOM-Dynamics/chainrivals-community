import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { setGrants } from "./grants";
import { getConnector } from "./registry";
import type { ConnectorCredentials, InstallationRow, ModuleId } from "./types";
import { encryptCredentials } from "./vault";

async function runHealth(
  adapter: NonNullable<ReturnType<typeof getConnector>>,
  credentials: ConnectorCredentials,
  config: Record<string, unknown>,
): Promise<{ health: string; lastError: string | null; status: InstallationRow["status"] }> {
  try {
    const result = await adapter.healthCheck(credentials, config);
    return {
      health: result.health,
      lastError: result.message || null,
      status: result.ok ? "connected" : "error",
    };
  } catch (error: any) {
    return {
      health: "error",
      lastError: error?.message || "Health check failed.",
      status: "error",
    };
  }
}

async function findExistingInstallation(
  admin: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  providerId: string,
  scope: "system" | "org",
  orgId?: string | null,
): Promise<InstallationRow | null> {
  let query = admin
    .from("connector_installations")
    .select("*")
    .eq("provider_id", providerId)
    .eq("scope", scope)
    .neq("status", "disabled");
  if (scope === "org") query = query.eq("org_id", orgId);
  const { data } = await query.order("updated_at", { ascending: false }).limit(1).maybeSingle();
  return (data as InstallationRow) || null;
}

function refreshSupabaseCacheIfNeeded(providerId: string) {
  if (providerId !== "supabase") return;
  void import("./capabilities/supabaseConfig").then(({ clearSupabaseConfigCache, resolveSupabaseConfig }) => {
    clearSupabaseConfigCache();
    void resolveSupabaseConfig();
  });
}

export async function createInstallation(input: {
  providerId: string;
  scope: "system" | "org";
  orgId?: string | null;
  userId: string;
  credentials: ConnectorCredentials;
  config?: Record<string, unknown>;
  grants?: Array<{ moduleId: ModuleId; capabilities: string[] }>;
}): Promise<{ ok: true; installation: InstallationRow } | { ok: false; error: string; status?: number }> {
  const adapter = getConnector(input.providerId);
  if (!adapter) return { ok: false, error: "Unknown connector.", status: 404 };
  if (adapter.manifest.comingSoon) return { ok: false, error: "This connector is coming soon.", status: 400 };
  if (adapter.manifest.authKind === "session_byok") {
    return { ok: false, error: "Session BYOK is managed from Threat Monitor, not as a durable installation.", status: 400 };
  }

  const config = input.config || {};
  const validation = adapter.validateConfig?.(config, input.credentials);
  if (validation) return { ok: false, error: validation, status: 400 };

  const encrypted = encryptCredentials(input.credentials);
  if (!encrypted) return { ok: false, error: "Connector vault is not configured. Set CONNECTORS_ENCRYPTION_KEY.", status: 503 };

  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: "Database is not configured.", status: 503 };

  if (input.scope === "system" && adapter.manifest.scope !== "system") {
    return { ok: false, error: "This connector cannot be installed as a system connector.", status: 400 };
  }
  if (input.scope === "org" && !input.orgId) return { ok: false, error: "Organization is required.", status: 400 };

  const healthState = await runHealth(adapter, input.credentials, config);

  const existing = await findExistingInstallation(admin, input.providerId, input.scope, input.orgId);
  let data: InstallationRow | null = null;

  if (existing) {
    const { data: updated, error } = await admin
      .from("connector_installations")
      .update({
        status: healthState.status,
        config,
        credentials_encrypted: encrypted,
        health: healthState.health,
        last_error: healthState.lastError,
        updated_at: new Date().toISOString(),
      })
      .eq("id", existing.id)
      .select("*")
      .single();
    if (error || !updated) return { ok: false, error: error?.message || "Failed to update installation.", status: 500 };
    data = updated as InstallationRow;
  } else {
    const { data: inserted, error } = await admin
      .from("connector_installations")
      .insert({
        scope: input.scope,
        org_id: input.scope === "org" ? input.orgId : null,
        provider_id: input.providerId,
        status: healthState.status,
        config,
        credentials_encrypted: encrypted,
        health: healthState.health,
        last_error: healthState.lastError,
        created_by: input.userId,
        updated_at: new Date().toISOString(),
      })
      .select("*")
      .single();

    if (error) {
      // Race on unique indexes — retry as update
      if (/duplicate|unique/i.test(error.message)) {
        const raced = await findExistingInstallation(admin, input.providerId, input.scope, input.orgId);
        if (raced) {
          const retry = await updateInstallation(raced.id, {
            credentials: input.credentials,
            config,
          });
          if (retry.ok) {
            refreshSupabaseCacheIfNeeded(input.providerId);
            const defaultGrants =
              input.grants ||
              adapter.manifest.compatibleModules.map((moduleId) => ({
                moduleId,
                capabilities: adapter.manifest.capabilities.map((c) => c.id),
              }));
            await setGrants(retry.installation.id, defaultGrants);
            return retry;
          }
        }
      }
      return { ok: false, error: error.message || "Failed to create installation.", status: 500 };
    }
    data = inserted as InstallationRow;
  }

  if (!data) return { ok: false, error: "Failed to create installation.", status: 500 };

  const defaultGrants =
    input.grants ||
    adapter.manifest.compatibleModules.map((moduleId) => ({
      moduleId,
      capabilities: adapter.manifest.capabilities.map((c) => c.id),
    }));
  await setGrants(data.id, defaultGrants);
  refreshSupabaseCacheIfNeeded(input.providerId);

  return { ok: true, installation: data };
}

export async function updateInstallation(
  id: string,
  patch: {
    credentials?: ConnectorCredentials;
    config?: Record<string, unknown>;
    status?: InstallationRow["status"];
  },
): Promise<{ ok: true; installation: InstallationRow } | { ok: false; error: string; status?: number }> {
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: "Database is not configured.", status: 503 };

  const { data: existing } = await admin.from("connector_installations").select("*").eq("id", id).maybeSingle();
  if (!existing) return { ok: false, error: "Installation not found.", status: 404 };

  const adapter = getConnector(existing.provider_id);
  if (!adapter) return { ok: false, error: "Unknown connector.", status: 404 };

  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.config) update.config = patch.config;
  if (patch.status) update.status = patch.status;

  const credentials: ConnectorCredentials | undefined = patch.credentials;
  if (patch.credentials) {
    const encrypted = encryptCredentials(patch.credentials);
    if (!encrypted) return { ok: false, error: "Connector vault is not configured.", status: 503 };
    update.credentials_encrypted = encrypted;
  }

  if (credentials || patch.config) {
    const { decryptCredentials } = await import("./vault");
    const creds = credentials || decryptCredentials(existing.credentials_encrypted);
    const config = (patch.config || existing.config || {}) as Record<string, unknown>;
    const validation = adapter.validateConfig?.(config, creds);
    if (validation) return { ok: false, error: validation, status: 400 };
    const healthState = await runHealth(adapter, creds, config);
    update.health = healthState.health;
    update.last_error = healthState.lastError;
    if (!patch.status) update.status = healthState.status;
  }

  const { data, error } = await admin.from("connector_installations").update(update).eq("id", id).select("*").single();
  if (error || !data) return { ok: false, error: error?.message || "Update failed.", status: 500 };
  refreshSupabaseCacheIfNeeded(existing.provider_id);
  return { ok: true, installation: data as InstallationRow };
}

export async function deleteInstallation(id: string): Promise<{ ok: boolean; error?: string }> {
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: "Database is not configured." };
  const { data: existing } = await admin.from("connector_installations").select("provider_id").eq("id", id).maybeSingle();
  const { error } = await admin.from("connector_installations").delete().eq("id", id);
  if (error) return { ok: false, error: error.message };
  if (existing?.provider_id) refreshSupabaseCacheIfNeeded(existing.provider_id);
  return { ok: true };
}

export async function testInstallation(id: string): Promise<{ ok: boolean; health: string; message?: string }> {
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, health: "error", message: "Database is not configured." };
  const { data: existing } = await admin.from("connector_installations").select("*").eq("id", id).maybeSingle();
  if (!existing) return { ok: false, health: "error", message: "Installation not found." };
  const adapter = getConnector(existing.provider_id);
  if (!adapter) return { ok: false, health: "error", message: "Unknown connector." };
  const { decryptCredentials } = await import("./vault");
  try {
    const credentials = decryptCredentials(existing.credentials_encrypted);
    const result = await adapter.healthCheck(credentials, existing.config || {});
    await admin
      .from("connector_installations")
      .update({
        health: result.health,
        last_error: result.message || null,
        status: result.ok ? "connected" : "error",
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);
    refreshSupabaseCacheIfNeeded(existing.provider_id);
    return { ok: result.ok, health: result.health, message: result.message };
  } catch (error: any) {
    return { ok: false, health: "error", message: error?.message || "Test failed." };
  }
}
