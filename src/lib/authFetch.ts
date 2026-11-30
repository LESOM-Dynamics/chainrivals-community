import { supabase } from "@/integrations/supabase/client";

/** `fetch` that attaches the signed-in user's Supabase access token, so the server can meter usage per account. */
export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) headers.set("Authorization", `Bearer ${token}`);
  }
  return fetch(input, { ...init, headers });
}

export async function postJson<T = any>(url: string, body: unknown, fallbackError: string): Promise<T> {
  const response = await authFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.error) {
    const error = new Error(data?.error || fallbackError) as Error & { code?: string; status?: number };
    error.code = data?.code;
    error.status = response.status;
    throw error;
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event("chainrivals:usage-changed"));
  return data as T;
}
