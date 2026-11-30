import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getEnvSupabaseAdmin,
  getResolvedSupabaseAdminSync,
  warmSupabaseConfig,
} from "@/lib/server/connectors/capabilities/supabaseConfig";

/**
 * Server-only Supabase admin client.
 * Prefers a healthy Marketplace system installation when the in-process cache
 * has been warmed; otherwise uses env (NEXT_PUBLIC_SUPABASE_URL +
 * SUPABASE_SERVICE_ROLE_KEY). Env remains the bootstrap so connector tables
 * can be read before a Marketplace install exists.
 */
export function getSupabaseAdmin(): SupabaseClient | null {
  warmSupabaseConfig();
  return getResolvedSupabaseAdminSync() || getEnvSupabaseAdmin();
}
