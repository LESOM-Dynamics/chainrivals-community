import { createClient } from "@supabase/supabase-js";
import type { ConnectorAdapter, ConnectorCredentials, HealthResult } from "../types";

export const supabaseAdapter: ConnectorAdapter = {
  manifest: {
    id: "supabase",
    name: "Supabase",
    tagline: "Auth, profiles, usage metering, and connector storage",
    description:
      "Connect your Supabase project for sign-in, quotas, agent traces, and Marketplace persistence. Environment variables (NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY) remain a bootstrap/fallback. A healthy Marketplace connection takes precedence on the server.",
    category: "cloud",
    icon: "Database",
    publisher: "ChainRivals",
    authKind: "api_key",
    scope: "system",
    featured: true,
    capabilities: [
      { id: "platform.auth", label: "User authentication", description: "Email and wallet sign-in" },
      { id: "platform.database", label: "Application database", description: "Profiles, usage, connectors, traces" },
      { id: "platform.admin", label: "Service-role admin access", description: "Server-side privileged operations" },
    ],
    compatibleModules: ["platform", "billing", "threat_monitor", "exploit_intel", "agents"],
    docsUrl: "https://supabase.com/docs/guides/api",
    setupHints: [
      "Copy Project URL and keys from Supabase → Project Settings → API.",
      "Use the publishable (anon) key for the browser and the secret service_role key for the server.",
      "Apply repo migrations so connector tables exist before relying on Marketplace persistence.",
    ],
    credentialFields: [
      { key: "url", label: "Project URL", type: "url", required: true, placeholder: "https://xxxx.supabase.co" },
      { key: "publishable_key", label: "Publishable / anon key", type: "password", required: true, placeholder: "sb_publishable_… or eyJ…" },
      { key: "service_role_key", label: "Service role key", type: "password", required: true, placeholder: "sb_secret_… or eyJ…" },
    ],
  },
  validateConfig(_config, credentials) {
    try {
      const url = new URL(credentials.url || "");
      if (!url.protocol.startsWith("https")) return "Project URL must be HTTPS.";
      if (!url.hostname.includes("supabase")) {
        // Allow self-hosted / custom domains but require https path-looking URL
        if (!credentials.url.includes("http")) return "Invalid project URL.";
      }
    } catch {
      return "A valid Supabase project URL is required.";
    }
    if (!credentials.publishable_key?.trim()) return "Publishable/anon key is required.";
    if (!credentials.service_role_key?.trim()) return "Service role key is required.";
    if (credentials.publishable_key === credentials.service_role_key) {
      return "Publishable and service role keys must be different.";
    }
    return null;
  },
  async healthCheck(credentials: ConnectorCredentials): Promise<HealthResult> {
    try {
      const admin = createClient(credentials.url, credentials.service_role_key, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { error } = await admin.from("profiles").select("id", { head: true, count: "exact" }).limit(1);
      if (error && /relation .* does not exist/i.test(error.message)) {
        return {
          ok: true,
          health: "degraded",
          message: "Credentials work, but profiles table is missing — run Supabase migrations.",
        };
      }
      if (error) return { ok: false, health: "error", message: error.message };

      const anon = createClient(credentials.url, credentials.publishable_key, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { error: anonError } = await anon.auth.getSession();
      if (anonError) return { ok: false, health: "error", message: `Publishable key check failed: ${anonError.message}` };

      return { ok: true, health: "healthy", message: "Supabase project reachable with both keys." };
    } catch (error: any) {
      return { ok: false, health: "error", message: error?.message || "Supabase health check failed." };
    }
  },
};
