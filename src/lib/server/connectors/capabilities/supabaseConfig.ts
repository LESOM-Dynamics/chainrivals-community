import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { decryptCredentials } from "../vault";

export interface SupabaseRuntimeConfig {
  url: string;
  publishableKey: string;
  serviceRoleKey: string;
  source: "installation" | "env";
  installationId?: string;
}

let cachedConfig: SupabaseRuntimeConfig | null | undefined;
let cachedAdmin: SupabaseClient | null | undefined;
let warming: Promise<void> | null = null;

function envConfig(): SupabaseRuntimeConfig | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !publishableKey || !serviceRoleKey) return null;
  return { url, publishableKey, serviceRoleKey, source: "env" };
}

/** Bootstrap client from env only — used to load Marketplace installations. */
export function getEnvSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function adminFromConfig(config: SupabaseRuntimeConfig): SupabaseClient {
  return createClient(config.url, config.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function setSupabaseConfigCache(config: SupabaseRuntimeConfig | null) {
  cachedConfig = config;
  cachedAdmin = config ? adminFromConfig(config) : null;
}

export function peekSupabaseConfigCache(): SupabaseRuntimeConfig | null | undefined {
  return cachedConfig;
}

export function clearSupabaseConfigCache() {
  cachedConfig = undefined;
  cachedAdmin = undefined;
  warming = null;
}

/** Load preferred Supabase config: Marketplace system installation → env. */
export async function resolveSupabaseConfig(): Promise<SupabaseRuntimeConfig | null> {
  const bootstrap = getEnvSupabaseAdmin();
  if (bootstrap) {
    try {
      const { data } = await bootstrap
        .from("connector_installations")
        .select("*")
        .eq("provider_id", "supabase")
        .eq("scope", "system")
        .eq("status", "connected")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (data?.credentials_encrypted) {
        try {
          const credentials = decryptCredentials(data.credentials_encrypted);
          if (credentials.url && credentials.publishable_key && credentials.service_role_key) {
            const config: SupabaseRuntimeConfig = {
              url: credentials.url,
              publishableKey: credentials.publishable_key,
              serviceRoleKey: credentials.service_role_key,
              source: "installation",
              installationId: data.id,
            };
            setSupabaseConfigCache(config);
            return config;
          }
        } catch {
          /* fall through */
        }
      }
    } catch {
      /* table may not exist yet */
    }
  }

  const fromEnv = envConfig();
  setSupabaseConfigCache(fromEnv);
  return fromEnv;
}

/** Warm cache in the background; safe to call on every request. */
export function warmSupabaseConfig(): void {
  if (cachedConfig !== undefined || warming) return;
  warming = resolveSupabaseConfig()
    .catch(() => null)
    .then(() => {
      warming = null;
    });
}

/**
 * Sync admin client: uses warmed Marketplace cache when available, else env.
 * Call warmSupabaseConfig() early in request handlers that need installation precedence.
 */
export function getResolvedSupabaseAdminSync(): SupabaseClient | null {
  if (cachedAdmin !== undefined) return cachedAdmin;
  const fromEnv = envConfig();
  if (!fromEnv) {
    cachedConfig = null;
    cachedAdmin = null;
    return null;
  }
  // Prefer env immediately; async warm may upgrade to installation later in-process.
  cachedConfig = fromEnv;
  cachedAdmin = adminFromConfig(fromEnv);
  warmSupabaseConfig();
  return cachedAdmin;
}

export async function getResolvedSupabaseAdmin(): Promise<SupabaseClient | null> {
  const config = await resolveSupabaseConfig();
  return config ? adminFromConfig(config) : null;
}

export function getPublicSupabaseConfigSync(): { url: string; publishableKey: string; source: "installation" | "env" } | null {
  if (cachedConfig) {
    return { url: cachedConfig.url, publishableKey: cachedConfig.publishableKey, source: cachedConfig.source };
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) return null;
  return { url, publishableKey, source: "env" };
}
