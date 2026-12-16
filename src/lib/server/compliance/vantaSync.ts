import { complianceEdition } from "@edition/compliance";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { getInstallation, loadCredentials } from "@/lib/server/connectors/resolve";
import { hasGrant } from "@/lib/server/connectors/grants";
import { configuredVantaResources, VANTA_MAX_RESOURCES, vantaBase, vantaSync } from "@/lib/server/connectors/providers/vanta";
import type { InstallationRow } from "@/lib/server/connectors/types";
import { type AlertCounts, type ContractForVanta, contractsToCustomResources, dropGuard, vantaLinkBase } from "./vantaMapping";

/**
 * Pushes a workspace's records to its Vanta tenant (see providers/vanta.ts and docs/VANTA.md).
 *
 * Vanta syncs are full-state: whatever a sync leaves out is deleted in Vanta. So a resource type is
 * synced only when its whole list was read without error; on any read error that type is skipped
 * and Vanta keeps what it had. A type the workspace has not granted is skipped the same way.
 * A list that would remove all, or more than half, of what was sent before is held until a
 * workspace admin confirms it (scheduled syncs never confirm). Each Vanta app may serve one
 * workspace only, or the workspaces would delete each other's records.
 */

export const VANTA_SYNC_EVENT = "vanta.sync";
const PAGE = 1000;

export interface VantaSyncPart {
  type: "monitored_contracts" | "security_tasks";
  status: "synced" | "skipped" | "failed" | "held" | "cleared";
  count?: number;
  reason?: string;
}

export interface VantaSyncResult {
  ok: boolean;
  at: string;
  trigger: "manual" | "schedule";
  parts: VantaSyncPart[];
  error?: string;
  /** Types configured but not updated in Vanta for over a day. */
  stale?: Array<{ type: VantaSyncPart["type"]; since: string | null }>;
}

export interface VantaSyncOptions {
  /** A workspace admin confirmed sending a list that removes many records. */
  confirmDrop?: boolean;
  /** A workspace admin asked to remove everything ChainRivals sent (before disconnecting). */
  clear?: boolean;
}

const STALE_AFTER_MS = 24 * 3_600_000;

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

export async function syncVantaInstallation(
  installationId: string,
  trigger: VantaSyncResult["trigger"] = "manual",
  options: VantaSyncOptions = {},
): Promise<VantaSyncResult> {
  if (trigger === "schedule") options = {};
  const at = new Date().toISOString();
  const fail = (error: string): VantaSyncResult => ({ ok: false, at, trigger, parts: [], error });
  const installation = await getInstallation(installationId);
  if (!installation || installation.provider_id !== "vanta") return fail("Vanta connector not found.");
  if (installation.status === "disabled") return fail("The Vanta connector is disabled.");
  if (installation.scope !== "org" || !installation.org_id) return fail("Vanta syncs a single workspace; connect it from that workspace.");
  if (running.has(installationId)) return fail("A Vanta sync is already running for this workspace.");
  running.add(installationId);
  try {
    const history = await recentVantaSyncs(installationId, 50);
    const result = await runSync(installation, at, trigger, options, history);
    result.stale = staleTypes(installation, result, history);
    if (result.stale.length) {
      const stale = `Vanta has not been updated for over a day: ${result.stale.map((t) => t.type.replace("_", " ")).join(", ")}.`;
      result.error = result.error ? `${stale} ${result.error}` : stale;
    }
    await recordSync(installation, result);
    return result;
  } finally {
    running.delete(installationId);
  }
}

/** The count each type had in its last sync that reached Vanta. */
function lastSent(history: VantaSyncResult[], type: VantaSyncPart["type"]): { count: number; at: string } | undefined {
  for (const h of history) {
    const p = h.parts?.find((x) => x.type === type && (x.status === "synced" || x.status === "cleared"));
    if (p) return { count: p.count ?? 0, at: h.at };
  }
  return undefined;
}

function staleTypes(installation: InstallationRow, result: VantaSyncResult, history: VantaSyncResult[]) {
  const out: NonNullable<VantaSyncResult["stale"]> = [];
  for (const type of ["monitored_contracts", "security_tasks"] as const) {
    const now = result.parts.find((p) => p.type === type);
    // Only types this sync tried and could not deliver (held or failed) can go stale.
    if (!now || (now.status !== "failed" && now.status !== "held")) continue;
    const last = lastSent(history, type);
    const since = last?.at ?? installation.created_at ?? null;
    if (since && Date.now() - new Date(since).getTime() > STALE_AFTER_MS) out.push({ type, since: last?.at ?? null });
  }
  return out;
}

/** Another workspace using the same Vanta app would delete this one's records on every sync. */
async function conflictingInstallation(installation: InstallationRow, clientKey: string): Promise<boolean> {
  const admin = getSupabaseAdmin();
  if (!admin) return false;
  const { data } = await admin.from("connector_installations").select("*").eq("provider_id", "vanta").neq("id", installation.id).neq("status", "disabled");
  for (const other of (data || []) as InstallationRow[]) {
    try {
      const c = await loadCredentials(other);
      if (`${vantaBase(c)}|${(c.client_id || "").trim()}` === clientKey) return true;
    } catch {
      // unreadable credentials cannot sync either
    }
  }
  return false;
}

async function runSync(
  installation: InstallationRow,
  at: string,
  trigger: VantaSyncResult["trigger"],
  options: VantaSyncOptions,
  history: VantaSyncResult[],
): Promise<VantaSyncResult> {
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
  if (await conflictingInstallation(installation, `${vantaBase(credentials)}|${(credentials.client_id || "").trim()}`)) {
    return {
      ok: false,
      at,
      trigger,
      parts: [],
      error: "This Vanta app is also connected in another ChainRivals workspace. Each workspace needs its own Vanta app, or they would delete each other's records. Nothing was sent.",
    };
  }

  /** Sends one type, unless it would remove many records without a confirmation. */
  const send = async (type: VantaSyncPart["type"], path: "custom_resource" | "security_task", resourceId: string, resources: unknown[]) => {
    const held = options.confirmDrop ? null : dropGuard(lastSent(history, type)?.count, resources.length);
    if (held) {
      parts.push({ type, status: "held", count: resources.length, reason: held });
      return;
    }
    await vantaSync(credentials, path, resourceId, resources);
    parts.push({ type, status: "synced", count: resources.length });
  };

  if (options.clear) {
    for (const r of configuredVantaResources(credentials)) {
      const type = r.path === "custom_resource" ? "monitored_contracts" : "security_tasks";
      try {
        await vantaSync(credentials, r.path, r.resourceId, []);
        parts.push({ type, status: "cleared", count: 0 });
      } catch (e: any) {
        parts.push({ type, status: "failed", reason: e?.message || "Removal failed." });
      }
    }
    const failedClear = parts.filter((p) => p.status === "failed");
    return { ok: !failedClear.length, at, trigger, parts, ...(failedClear.length ? { error: failedClear.map((p) => p.reason).join(" ") } : {}) };
  }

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
        await send("monitored_contracts", "custom_resource", r.resourceId, resources);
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
        await send("security_tasks", "security_task", r.resourceId, tasks);
      } catch (e: any) {
        parts.push({ type: "security_tasks", status: "failed", reason: e?.message || "Sync failed." });
      }
    }
  }
  const problems = parts.filter((p) => p.status === "failed" || p.status === "held");
  const synced = parts.some((p) => p.status === "synced");
  return {
    ok: problems.length === 0 && synced,
    at,
    trigger,
    parts,
    ...(problems.length
      ? { error: problems.map((p) => p.reason).join(" ") }
      : !synced
        ? { error: "Nothing to sync: grant the connector to WatchTower or Investigator." }
        : {}),
  };
}

async function recordSync(installation: InstallationRow, result: VantaSyncResult) {
  const admin = getSupabaseAdmin();
  if (!admin) return;
  await admin.from("connector_events").insert({ installation_id: installation.id, kind: VANTA_SYNC_EVENT, payload: result });
  const anySynced = result.parts.some((p) => p.status === "synced" || p.status === "cleared");
  await admin
    .from("connector_installations")
    .update({
      health: result.ok ? "healthy" : result.stale?.length ? "error" : anySynced ? "degraded" : "error",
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
