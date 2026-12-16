import { complianceEdition } from "@edition/compliance";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { getInstallation, loadCredentials } from "@/lib/server/connectors/resolve";
import { hasGrant } from "@/lib/server/connectors/grants";
import { configuredVantaResources, VANTA_MAX_RESOURCES, vantaSync } from "@/lib/server/connectors/providers/vanta";
import type { InstallationRow } from "@/lib/server/connectors/types";
import { type AlertCounts, type ContractForVanta, contractsToCustomResources, vantaLinkBase } from "./vantaMapping";

/**
 * Pushes a workspace's records to its Vanta tenant (see providers/vanta.ts and docs/VANTA.md).
 *
 * Vanta syncs are full-state: whatever a sync leaves out is deleted in Vanta. So a resource type is
 * synced only when its whole list was read without error; on any read error that type is skipped
 * and Vanta keeps what it had. A type the workspace has not granted is skipped the same way.
 */

export const VANTA_SYNC_EVENT = "vanta.sync";
const PAGE = 1000;

export interface VantaSyncPart {
  type: "monitored_contracts" | "security_tasks";
  status: "synced" | "skipped" | "failed";
  count?: number;
  reason?: string;
}

export interface VantaSyncResult {
  ok: boolean;
  at: string;
  trigger: "manual" | "schedule";
  parts: VantaSyncPart[];
  error?: string;
}

const running = new Set<string>();

async function pageAll<T>(fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await fetchPage(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data || []));
    if (!data || data.length < PAGE) return out;
    if (out.length > VANTA_MAX_RESOURCES * 20) throw new Error("Too many rows to sync in one pass.");
  }
}

/** Every contract monitored by a member of the workspace, with alert counts for the last 30 days. */
export async function collectWorkspaceContracts(orgId: string): Promise<{ contracts: ContractForVanta[]; alerts: Map<string, AlertCounts> }> {
  const admin = getSupabaseAdmin();
  if (!admin) throw new Error("Database is not configured.");
  const members = await pageAll<{ user_id: string }>((a, b) => admin.from("organization_members").select("user_id").eq("org_id", orgId).order("user_id").range(a, b));
  const userIds = [...new Set(members.map((m) => m.user_id))];
  if (!userIds.length) return { contracts: [], alerts: new Map() };

  const full = "id, user_id, chain, address, label, last_alert_at, created_at, last_block, stream_seen_at";
  const basic = "id, user_id, chain, address, label, last_alert_at, created_at";
  let contracts: ContractForVanta[];
  try {
    contracts = await pageAll<ContractForVanta>((a, b) => admin.from("monitored_contracts").select(full).in("user_id", userIds).order("id").range(a, b));
  } catch (e: any) {
    if (!/last_block|stream_seen_at/.test(e?.message || "")) throw e;
    // Database not migrated to 20261216010000 yet.
    contracts = await pageAll<ContractForVanta>((a, b) => admin.from("monitored_contracts").select(basic).in("user_id", userIds).order("id").range(a, b));
  }

  const alerts = new Map<string, AlertCounts>();
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const ids = contracts.map((c) => c.id);
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const rows = await pageAll<{ monitor_id: string; severity: string | null }>((a, b) =>
      admin.from("monitor_alerts").select("monitor_id, severity").in("monitor_id", chunk).gte("created_at", since).order("id").range(a, b),
    );
    for (const r of rows) {
      const c = alerts.get(r.monitor_id) || { total: 0, critical: 0, high: 0 };
      c.total++;
      if ((r.severity || "").toLowerCase() === "critical") c.critical++;
      if ((r.severity || "").toLowerCase() === "high") c.high++;
      alerts.set(r.monitor_id, c);
    }
  }
  return { contracts, alerts };
}

export async function syncVantaInstallation(installationId: string, trigger: VantaSyncResult["trigger"] = "manual"): Promise<VantaSyncResult> {
  const at = new Date().toISOString();
  const fail = (error: string): VantaSyncResult => ({ ok: false, at, trigger, parts: [], error });
  const installation = await getInstallation(installationId);
  if (!installation || installation.provider_id !== "vanta") return fail("Vanta connector not found.");
  if (installation.status === "disabled") return fail("The Vanta connector is disabled.");
  if (installation.scope !== "org" || !installation.org_id) return fail("Vanta syncs a single workspace; connect it from that workspace.");
  if (running.has(installationId)) return fail("A Vanta sync is already running for this workspace.");
  running.add(installationId);
  try {
    const result = await runSync(installation, at, trigger);
    await recordSync(installation, result);
    return result;
  } finally {
    running.delete(installationId);
  }
}

async function runSync(installation: InstallationRow, at: string, trigger: VantaSyncResult["trigger"]): Promise<VantaSyncResult> {
  let credentials;
  try {
    credentials = await loadCredentials(installation);
  } catch {
    return { ok: false, at, trigger, parts: [], error: "Stored Vanta credentials could not be read; enter them again." };
  }
  let linkBase: string;
  try {
    linkBase = vantaLinkBase(credentials.link_base_url);
  } catch (e: any) {
    return { ok: false, at, trigger, parts: [], error: e.message };
  }
  const orgId = installation.org_id!;
  const parts: VantaSyncPart[] = [];

  for (const r of configuredVantaResources(credentials)) {
    if (r.path === "custom_resource") {
      if (!(await hasGrant(installation.id, "watchtower", "compliance.sync"))) {
        parts.push({ type: "monitored_contracts", status: "skipped", reason: "Not granted to WatchTower." });
        continue;
      }
      try {
        const { contracts, alerts } = await collectWorkspaceContracts(orgId);
        const resources = contractsToCustomResources(contracts, alerts, linkBase);
        if (resources.length > VANTA_MAX_RESOURCES) throw new Error(`${resources.length} contracts is over Vanta's ${VANTA_MAX_RESOURCES} per sync; nothing was sent.`);
        await vantaSync(credentials, "custom_resource", r.resourceId, resources);
        parts.push({ type: "monitored_contracts", status: "synced", count: resources.length });
      } catch (e: any) {
        parts.push({ type: "monitored_contracts", status: "failed", reason: e?.message || "Sync failed." });
      }
    } else {
      if (!(await hasGrant(installation.id, "investigator", "compliance.sync"))) {
        parts.push({ type: "security_tasks", status: "skipped", reason: "Not granted to Investigator." });
        continue;
      }
      try {
        const tasks = await complianceEdition.securityTasks(orgId, linkBase);
        if (tasks === null) {
          parts.push({ type: "security_tasks", status: "skipped", reason: "Incident cases sync with ChainRivals Cloud (Investigator)." });
          continue;
        }
        if (tasks.length > VANTA_MAX_RESOURCES) throw new Error(`${tasks.length} tasks is over Vanta's ${VANTA_MAX_RESOURCES} per sync; nothing was sent.`);
        await vantaSync(credentials, "security_task", r.resourceId, tasks);
        parts.push({ type: "security_tasks", status: "synced", count: tasks.length });
      } catch (e: any) {
        parts.push({ type: "security_tasks", status: "failed", reason: e?.message || "Sync failed." });
      }
    }
  }
  const failed = parts.filter((p) => p.status === "failed");
  return {
    ok: failed.length === 0 && parts.some((p) => p.status === "synced"),
    at,
    trigger,
    parts,
    ...(failed.length ? { error: failed.map((p) => p.reason).join(" ") } : !parts.some((p) => p.status === "synced") ? { error: "Nothing to sync: grant the connector to WatchTower or Investigator." } : {}),
  };
}

async function recordSync(installation: InstallationRow, result: VantaSyncResult) {
  const admin = getSupabaseAdmin();
  if (!admin) return;
  await admin.from("connector_events").insert({ installation_id: installation.id, kind: VANTA_SYNC_EVENT, payload: result });
  const anySynced = result.parts.some((p) => p.status === "synced");
  await admin
    .from("connector_installations")
    .update({
      health: result.ok ? "healthy" : anySynced ? "degraded" : "error",
      last_error: result.error ? `Vanta sync: ${result.error}`.slice(0, 1000) : null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", installation.id);
}

export async function recentVantaSyncs(installationId: string, limit = 10): Promise<VantaSyncResult[]> {
  const admin = getSupabaseAdmin();
  if (!admin) return [];
  const { data } = await admin
    .from("connector_events")
    .select("payload, created_at")
    .eq("installation_id", installationId)
    .eq("kind", VANTA_SYNC_EVENT)
    .order("created_at", { ascending: false })
    .limit(Math.min(limit, 50));
  return ((data || []) as Array<{ payload: VantaSyncResult }>).map((r) => r.payload);
}

/** Cron: sync every connected Vanta workspace whose last sync is older than the interval (default 60 minutes). */
export async function syncDueVantaInstallations(opts: { max?: number; intervalMinutes?: number } = {}): Promise<{ synced: number; failed: number; skipped: number }> {
  const admin = getSupabaseAdmin();
  if (!admin) return { synced: 0, failed: 0, skipped: 0 };
  const interval = (opts.intervalMinutes ?? Number(process.env.VANTA_SYNC_INTERVAL_MINUTES || 60)) * 60_000;
  const { data } = await admin.from("connector_installations").select("id").eq("provider_id", "vanta").eq("scope", "org").in("status", ["connected", "error"]);
  let synced = 0;
  let failed = 0;
  let skipped = 0;
  for (const { id } of (data || []) as Array<{ id: string }>) {
    if (synced + failed >= (opts.max ?? 20)) break;
    const [last] = await recentVantaSyncs(id, 1);
    if (last && Date.now() - new Date(last.at).getTime() < interval - 60_000) {
      skipped++;
      continue;
    }
    const result = await syncVantaInstallation(id, "schedule");
    if (result.ok) synced++;
    else failed++;
  }
  return { synced, failed, skipped };
}
