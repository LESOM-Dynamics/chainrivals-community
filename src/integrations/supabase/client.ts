import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";
import { brokeredPreviewStorage } from "./previewAuthStorage";

/**
 * What an email link (confirmation, password reset) brought the user back with. Read before
 * the client is created, because the client consumes and clears the URL hash on startup.
 */
function readAuthLink(): { type: string | null; error: string | null } {
  if (typeof window === "undefined") return { type: null, error: null };
  const params = new URLSearchParams(window.location.hash.replace(/^#/, "") || window.location.search);
  return { type: params.get("type"), error: params.get("error_description") };
}
export const authLinkOnLoad = readAuthLink();

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

/** Supabase client; null if env vars are missing (anonymous-only mode). */
export const supabase =
  SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY
    ? createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
        auth: {
          storage: brokeredPreviewStorage(),
          persistSession: true,
          autoRefreshToken: true,
        },
      })
    : null;
