import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { listGrants } from "./grants";
import { getConnector } from "./registry";
import type {
  CatalogEntry,
  ConnectorCredentials,
  InstallationRow,
  ModuleId,
} from "./types";
import { decryptCredentials } from "./vault";
import { sandboxFromEnv } from "@/lib/server/sandbox/registry";

export async function getInstallation(id: string): Promise<InstallationRow | null> {
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  const { data } = await admin.from("connector_installations").select("*").eq("id", id).maybeSingle();
  return (data as InstallationRow) || null;
}

export async function listInstallations(opts: {
  orgId?: string | null;
  includeSystem?: boolean;
}): Promise<InstallationRow[]> {
  const admin = getSupabaseAdmin();
  if (!admin) return [];
  let query = admin.from("connector_installations").select("*").neq("status", "disabled");
  if (opts.includeSystem && opts.orgId) {
    query = query.or(`scope.eq.system,org_id.eq.${opts.orgId}`);
  } else if (opts.orgId) {
    query = query.eq("org_id", opts.orgId);
  } else if (opts.includeSystem) {
    query = query.eq("scope", "system");
  }
  const { data } = await query.order("updated_at", { ascending: false });
  return (data as InstallationRow[]) || [];
}

export async function loadCredentials(installation: InstallationRow): Promise<ConnectorCredentials> {
  return decryptCredentials(installation.credentials_encrypted);
}

export async function findInstallationsForCapability(
  capability: string,
  moduleId: ModuleId,
  orgId?: string | null,
): Promise<Array<{ installation: InstallationRow; credentials: ConnectorCredentials }>> {
  const installations = await listInstallations({ orgId, includeSystem: true });
  const matched: Array<{ installation: InstallationRow; credentials: ConnectorCredentials }> = [];
  for (const installation of installations) {
    if (installation.status !== "connected") continue;
    const adapter = getConnector(installation.provider_id);
    if (!adapter?.manifest.capabilities.some((c) => c.id === capability)) continue;
    const grants = await listGrants(installation.id);
    const grant = grants.find((g) => g.moduleId === moduleId);
    if (!grant) continue;
    if (!grant.capabilities.includes(capability) && !grant.capabilities.includes("*")) continue;
    try {
      const credentials = await loadCredentials(installation);
      matched.push({ installation, credentials });
    } catch {
      /* skip undecryptable */
    }
  }
  return matched;
}

export async function buildCatalog(orgId?: string | null): Promise<CatalogEntry[]> {
  const { listManifests } = await import("./registry");
  const installations = await listInstallations({ orgId, includeSystem: true });
  const byProvider = new Map<string, InstallationRow>();
  for (const row of installations) {
    if (!byProvider.has(row.provider_id)) byProvider.set(row.provider_id, row);
  }

  const entries: CatalogEntry[] = [];
  for (const manifest of listManifests()) {
    const installation = byProvider.get(manifest.id) || null;
    let usingEnvFallback = false;
    if (manifest.id === "supabase" && !installation) {
      usingEnvFallback = Boolean(
        process.env.NEXT_PUBLIC_SUPABASE_URL
          && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
          && process.env.SUPABASE_SERVICE_ROLE_KEY,
      );
    }
    if (manifest.id === "stripe" && !installation) {
      usingEnvFallback = Boolean(
        process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PRICE_ID && process.env.STRIPE_WEBHOOK_SECRET,
      );
    }
    if (manifest.id === "forta" && !installation) {
      usingEnvFallback = Boolean(process.env.FORTA_API_KEY && process.env.FORTA_BOT_IDS);
    }
    if (manifest.id === "generic_https_feed" && !installation) {
      usingEnvFallback = Boolean(process.env.THREAT_INTEL_FEED_URL || process.env.THREAT_INTEL_SOURCES_JSON);
    }
    if (manifest.id === "exa" && !installation) {
      usingEnvFallback = Boolean(process.env.EXA_API_KEY);
    }
    if (manifest.id === "tavily" && !installation) {
      usingEnvFallback = Boolean(process.env.TAVILY_API_KEY);
    }
    if (manifest.id === "keystone" && !installation) {
      usingEnvFallback = Boolean(process.env.KEYSTONE_URL && process.env.KEYSTONE_API_KEY);
    }
    if (manifest.category === "sandbox" && !installation) {
      usingEnvFallback = sandboxFromEnv()?.id === manifest.id;
    }

    if (!installation) {
      entries.push({
        ...manifest,
        installation: usingEnvFallback
          ? {
              id: `env:${manifest.id}`,
              status: "connected",
              health: "env_fallback",
              lastError: null,
              config: {},
              grants: [],
              usingEnvFallback: true,
            }
          : null,
      });
      continue;
    }

    const grants = await listGrants(installation.id);
    entries.push({
      ...manifest,
      installation: {
        id: installation.id,
        status: installation.status,
        health: installation.health,
        lastError: installation.last_error,
        config: installation.config || {},
        grants: grants.map((g) => ({ moduleId: g.moduleId, capabilities: g.capabilities })),
        usingEnvFallback: false,
      },
    });
  }
  return entries;
}
