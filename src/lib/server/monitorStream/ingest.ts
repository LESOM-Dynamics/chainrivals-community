import { getSupabaseAdmin } from "../supabaseAdmin";
import { notifyMonitorOwner, type MonitorRow } from "../monitors";
import { evaluateLogs, type RawLog } from "./rules";

/**
 * Record alerts for monitored contracts from raw logs (from the stream worker or the polling
 * fallback) and notify owners. Idempotent: monitor_alerts is unique on (monitor, alert id), so
 * a log seen twice (reconnect backfill, poll after stream) is recorded once.
 * Low-severity single outflows are recorded but not pushed, to keep channels quiet.
 */
export async function ingestLogs(chain: string, logs: RawLog[], opts: { toBlock?: number; via: "stream" | "poll" }) {
  const admin = getSupabaseAdmin();
  if (!admin) return { monitors: 0, alerts: 0, notified: 0 };
  const { data: monitors } = await admin.from("monitored_contracts").select("id, user_id, chain, address, label, last_alert_at, created_at, last_block").eq("chain", chain).limit(5000);
  if (!monitors?.length) return { monitors: 0, alerts: 0, notified: 0 };
  const byAddress = new Map<string, (MonitorRow & { last_block: number | null })[]>();
  for (const m of monitors as any[]) byAddress.set(m.address.toLowerCase(), [...(byAddress.get(m.address.toLowerCase()) || []), m]);

  const results = evaluateLogs(logs, [...byAddress.keys()]);
  let alerts = 0;
  let notified = 0;
  for (const [address, list] of results) {
    for (const monitor of byAddress.get(address) || []) {
      for (const alert of list) {
        const { data: inserted, error } = await admin
          .from("monitor_alerts")
          .insert({
            monitor_id: monitor.id,
            alert_id: alert.alertId,
            severity: alert.severity,
            alert_type: alert.type,
            message: alert.message,
            tx_hash: alert.txHash,
            source: opts.via === "stream" ? "chain:stream" : "chain:poll",
            observed_at: new Date().toISOString(),
          })
          .select("id")
          .maybeSingle();
        if (error || !inserted) continue;
        alerts += 1;
        if (alert.severity === "info" || alert.severity === "low") continue;
        await admin.from("monitored_contracts").update({ last_alert_at: new Date().toISOString() }).eq("id", monitor.id);
        notified += await notifyMonitorOwner(monitor, { id: alert.alertId, sev: alert.severity, type: alert.type, msg: alert.message, tx: alert.txHash, src: `chain:${opts.via}`, addr: monitor.address } as any);
      }
    }
  }
  if (opts.toBlock != null) {
    const patch: Record<string, unknown> = { last_block: opts.toBlock };
    if (opts.via === "stream") patch.stream_seen_at = new Date().toISOString();
    await admin.from("monitored_contracts").update(patch).eq("chain", chain).or(`last_block.is.null,last_block.lt.${opts.toBlock}`);
  } else if (opts.via === "stream") {
    await admin.from("monitored_contracts").update({ stream_seen_at: new Date().toISOString() }).eq("chain", chain);
  }
  return { monitors: monitors.length, alerts, notified };
}
