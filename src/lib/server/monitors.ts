import { CHAINS_BY_ID } from "@/lib/constants";
import { getSupabaseAdmin } from "./supabaseAdmin";
import { collectThreatIntel, configuredSources, type ThreatAlert } from "./threatIntel";
import { findInstallationsForCapability } from "./connectors/resolve";
import { enqueueDelivery } from "./connectors/capabilities/notify";
import { ensurePersonalOrg } from "./connectors/orgs";

/**
 * Monitored contracts: the per-plan "contracts you watch" quota.
 *
 * A user registers chain + address. The sweep (run from the connector-deliveries
 * cron) pulls the configured Threat Monitor feeds, records alerts that mention a
 * monitored address, and notifies the owner's own connector channels (never the
 * deployment's system channels).
 */

export interface MonitorRow {
  id: string;
  user_id: string;
  chain: string;
  address: string;
  label: string | null;
  last_alert_at: string | null;
  created_at: string;
  last_block?: number | null;
  stream_seen_at?: string | null;
}

const ADDRESS_RE = /^[A-Za-z0-9:_.\-]{3,128}$/;

export function validateMonitorInput(body: unknown): { chain: string; address: string; label: string | null } | { error: string } {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const chain = typeof b.chain === "string" ? b.chain.trim() : "";
  const address = typeof b.address === "string" ? b.address.trim() : "";
  const label = typeof b.label === "string" && b.label.trim() ? b.label.trim().slice(0, 80) : null;
  if (!chain || !(chain in CHAINS_BY_ID)) return { error: "Choose a supported chain." };
  if (!ADDRESS_RE.test(address)) return { error: "Enter a valid contract or program address." };
  return { chain, address, label };
}

export async function listMonitors(userId: string): Promise<Array<MonitorRow & { alerts: any[] }>> {
  const admin = getSupabaseAdmin();
  if (!admin) return [];
  let { data, error }: { data: any[] | null; error: { message: string } | null } = await admin
    .from("monitored_contracts")
    .select("id, user_id, chain, address, label, last_alert_at, created_at, last_block, stream_seen_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error && /last_block|stream_seen_at/.test(error.message)) {
    // Database not migrated to 20261216010000 yet.
    ({ data, error } = await admin.from("monitored_contracts").select("id, user_id, chain, address, label, last_alert_at, created_at").eq("user_id", userId).order("created_at", { ascending: false }));
  }
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as MonitorRow[];
  if (rows.length === 0) return [];
  const { data: alerts } = await admin
    .from("monitor_alerts")
    .select("monitor_id, alert_id, severity, alert_type, message, tx_hash, source, observed_at, created_at")
    .in("monitor_id", rows.map((r) => r.id))
    .order("created_at", { ascending: false })
    .limit(200);
  return rows.map((r) => ({ ...r, alerts: (alerts ?? []).filter((a: any) => a.monitor_id === r.id).slice(0, 10) }));
}

export async function addMonitor(
  userId: string,
  limit: number,
  input: { chain: string; address: string; label: string | null },
): Promise<{ ok: true; monitor: MonitorRow } | { ok: false; status: number; error: string; code?: string }> {
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, status: 503, error: "Monitoring needs Supabase configured on this deployment." };
  const { count } = await admin.from("monitored_contracts").select("id", { count: "exact", head: true }).eq("user_id", userId);
  if ((count ?? 0) >= limit) {
    return { ok: false, status: 429, code: "usage_limit", error: `Your plan monitors up to ${limit} contract${limit === 1 ? "" : "s"}. Remove one or upgrade.` };
  }
  const { data, error } = await admin
    .from("monitored_contracts")
    .insert({ user_id: userId, chain: input.chain, address: input.address, label: input.label })
    .select("id, user_id, chain, address, label, last_alert_at, created_at")
    .single();
  if (error) {
    if (error.code === "23505") return { ok: false, status: 409, error: "You already monitor this contract." };
    return { ok: false, status: 500, error: "Could not save the monitor." };
  }
  return { ok: true, monitor: data as MonitorRow };
}

export async function removeMonitor(userId: string, id: string): Promise<boolean> {
  const admin = getSupabaseAdmin();
  if (!admin) return false;
  const { data, error } = await admin.from("monitored_contracts").delete().eq("id", id).eq("user_id", userId).select("id");
  return !error && (data?.length ?? 0) > 0;
}

/** Pure matcher: which alerts mention which monitors (case-insensitive address match). */
export function matchAlerts(monitors: Pick<MonitorRow, "id" | "address">[], alerts: ThreatAlert[]) {
  const byAddress = new Map<string, string[]>();
  for (const m of monitors) {
    const key = m.address.toLowerCase();
    byAddress.set(key, [...(byAddress.get(key) ?? []), m.id]);
  }
  const out: Array<{ monitorId: string; alert: ThreatAlert }> = [];
  for (const alert of alerts) {
    const ids = alert.addr ? byAddress.get(alert.addr.toLowerCase()) : undefined;
    if (ids) for (const monitorId of ids) out.push({ monitorId, alert });
  }
  return out;
}

export async function sweepMonitors(): Promise<{ monitors: number; alerts: number; matched: number; notified: number }> {
  const admin = getSupabaseAdmin();
  if (!admin) return { monitors: 0, alerts: 0, matched: 0, notified: 0 };
  const { data: monitors } = await admin.from("monitored_contracts").select("id, user_id, chain, address, label").limit(5000);
  if (!monitors?.length) return { monitors: 0, alerts: 0, matched: 0, notified: 0 };

  const intel = await collectThreatIntel(configuredSources());
  const matches = matchAlerts(monitors as MonitorRow[], intel.alerts);
  let matched = 0;
  let notified = 0;

  for (const { monitorId, alert } of matches) {
    const { data: inserted, error } = await admin
      .from("monitor_alerts")
      .insert({
        monitor_id: monitorId,
        alert_id: alert.id || `${alert.tx}:${alert.type}`,
        severity: alert.sev,
        alert_type: alert.type,
        message: alert.msg,
        tx_hash: alert.tx || null,
        source: alert.src,
        observed_at: alert.ts ? new Date(alert.ts).toISOString() : null,
      })
      .select("id")
      .maybeSingle();
    if (error || !inserted) continue; // duplicate (already recorded) or write failure
    matched++;
    const monitor = (monitors as MonitorRow[]).find((m) => m.id === monitorId)!;
    await admin.from("monitored_contracts").update({ last_alert_at: new Date().toISOString() }).eq("id", monitorId);
    notified += await notifyMonitorOwner(monitor, alert);
  }
  return { monitors: monitors.length, alerts: intel.alerts.length, matched, notified };
}

export async function notifyMonitorOwner(monitor: MonitorRow, alert: ThreatAlert): Promise<number> {
  try {
    const orgId = await ensurePersonalOrg(monitor.user_id);
    if (!orgId) return 0;
    const installs = await findInstallationsForCapability("notify.channel", "threat_monitor", orgId);
    let sent = 0;
    for (const { installation } of installs) {
      // Only the owner's own channels — never the deployment's system-wide installations.
      if (installation.scope !== "org" || installation.org_id !== orgId) continue;
      await enqueueDelivery({
        installationId: installation.id,
        capability: "notify.channel",
        payload: {
          title: `[${(alert.sev || "info").toUpperCase()}] ${monitor.label || monitor.address}`,
          body: `${alert.type}: ${alert.msg}${alert.tx ? `\nTx: ${alert.tx}` : ""}\nMonitored contract ${monitor.address} on ${monitor.chain}.`,
          severity: alert.sev,
        },
      });
      sent++;
    }
    return sent;
  } catch {
    return 0;
  }
}
