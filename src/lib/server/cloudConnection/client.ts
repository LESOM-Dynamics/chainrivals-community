/**
 * Cloud Link, self-hosted side: talk to the ChainRivals Cloud workspace this install is linked to.
 *
 * A Community install links with a link token created in ChainRivals Cloud (Compute → Cloud Link).
 * Linked, it can run always-on watchers and commands on ChainRivals-hosted VMs, read the
 * ChainRivals network intel feed, contribute its findings, and open Investigator cases, each as the
 * Cloud workspace's plan allows. Nothing is sent to Cloud until the install is linked.
 */
import { decryptCredentials, encryptCredentials } from "@/lib/server/connectors/vault";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { cloudBaseUrl } from "@/lib/edition";
import type { ComputeEntitlements, Tier } from "@/lib/pricing";

export const LINK_TOKEN_PREFIX = "crl_";
export const LINK_TOKEN_RE = /^crl_[0-9a-f]{64}$/;

export interface CloudConnection {
  url: string;
  token: string;
  source: "env" | "database";
  linkedAt?: string;
}

export interface CloudWorkspaceInfo {
  workspace: { id: string; name: string };
  plan: Tier;
  features: ComputeEntitlements & { investigator: boolean };
  usage: { hostedWatchers: number; hostedMinutes: number };
  intel: { contribute: boolean };
  link: { id: string; name: string };
}

export class CloudLinkError extends Error {
  constructor(
    message: string,
    readonly status = 502,
    readonly extra: { code?: string; upgradeUrl?: string } = {},
  ) {
    super(message);
  }
}

function cleanUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

/** The link, from env (CHAINRIVALS_CLOUD_LINK_TOKEN) or the database; null when not linked. */
export async function getCloudConnection(): Promise<CloudConnection | null> {
  const envToken = process.env.CHAINRIVALS_CLOUD_LINK_TOKEN?.trim();
  if (envToken) return { url: cleanUrl(process.env.CHAINRIVALS_CLOUD_URL || cloudBaseUrl()), token: envToken, source: "env" };
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  const { data, error } = await admin.from("cloud_connection").select("cloud_url, token_enc, linked_at").eq("id", 1).maybeSingle();
  if (error || !data) return null;
  try {
    const token = String(decryptCredentials(data.token_enc).token || "");
    return token ? { url: cleanUrl(data.cloud_url), token, source: "database", linkedAt: data.linked_at } : null;
  } catch {
    return null;
  }
}

export async function saveCloudConnection(url: string, token: string, userId: string | null): Promise<void> {
  const admin = getSupabaseAdmin();
  if (!admin) throw new CloudLinkError("This install needs its database to store the link.", 503);
  const enc = encryptCredentials({ token });
  if (!enc) throw new CloudLinkError("Set CONNECTORS_ENCRYPTION_KEY so the link token can be stored encrypted.", 503);
  const { error } = await admin
    .from("cloud_connection")
    .upsert({ id: 1, cloud_url: cleanUrl(url), token_enc: enc, token_prefix: token.slice(0, 10), linked_by: userId, linked_at: new Date().toISOString() });
  if (error) throw new CloudLinkError(`Could not save the link: ${error.message}`, 500);
  infoCache = null;
}

export async function deleteCloudConnection(): Promise<void> {
  const admin = getSupabaseAdmin();
  if (admin) await admin.from("cloud_connection").delete().eq("id", 1);
  infoCache = null;
}

/** Call the linked Cloud workspace's API (`/api/cloud/v1/...`). */
export async function cloudFetch<T>(conn: CloudConnection, path: string, init: { method?: string; body?: unknown; timeoutMs?: number } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${conn.url}/api/cloud/v1${path}`, {
      method: init.method || (init.body === undefined ? "GET" : "POST"),
      headers: {
        authorization: `Bearer ${conn.token}`,
        "content-type": "application/json",
        "x-chainrivals-instance": process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || "",
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(init.timeoutMs ?? 15_000),
    });
  } catch (e) {
    throw new CloudLinkError(`ChainRivals Cloud is not reachable (${(e as Error).message}).`, 502);
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const message = data?.error || `ChainRivals Cloud answered ${res.status}.`;
    throw new CloudLinkError(res.status === 401 ? "The Cloud link token was revoked or is wrong. Link this install again." : message, res.status, {
      code: data?.code,
      upgradeUrl: data?.upgradeUrl,
    });
  }
  return data as T;
}

let infoCache: { at: number; key: string; info: CloudWorkspaceInfo } | null = null;

/** The linked workspace, its plan and what it includes (cached for a minute). */
export async function cloudWorkspaceInfo(conn: CloudConnection, opts: { fresh?: boolean } = {}): Promise<CloudWorkspaceInfo> {
  const key = `${conn.url}|${conn.token.slice(0, 12)}`;
  if (!opts.fresh && infoCache && infoCache.key === key && Date.now() - infoCache.at < 60_000) return infoCache.info;
  const info = await cloudFetch<CloudWorkspaceInfo>(conn, "/link", { timeoutMs: 8_000 });
  infoCache = { at: Date.now(), key, info };
  return info;
}
