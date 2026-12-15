import { CHAINS_BY_ID } from "@/lib/constants";
import { getSupabaseAdmin } from "../supabaseAdmin";
import { ingestLogs } from "./ingest";
import { logFilters, type RawLog } from "./rules";

/**
 * Real-time monitors, polling fallback. Reads logs for every monitored EVM contract since the
 * block each chain last reached, in bounded ranges. Runs from the scheduled job; when the
 * stream worker (scripts/monitor-stream.mjs) is connected for a chain, this only backfills.
 *
 * RPC per chain: MONITOR_RPC_URL_<chainId> (e.g. MONITOR_RPC_URL_1), else the chain's public RPC.
 */

export function rpcUrlFor(chain: string): string | null {
  return process.env[`MONITOR_RPC_URL_${chain}`]?.trim() || CHAINS_BY_ID[chain]?.rpcUrl || null;
}

export function wsUrlFor(chain: string): string | null {
  return process.env[`MONITOR_WS_URL_${chain}`]?.trim() || null;
}

async function rpc<T>(url: string, method: string, params: unknown[]): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(`${method}: ${body.error.message || JSON.stringify(body.error)}`);
  return body.result as T;
}

const hex = (n: number) => `0x${n.toString(16)}`;

export async function pollMonitorLogs(opts: { maxRange?: number; startLag?: number; streamFreshSeconds?: number } = {}) {
  const admin = getSupabaseAdmin();
  if (!admin) return { chains: 0, logs: 0, alerts: 0, errors: [] as string[] };
  const { data: monitors } = await admin.from("monitored_contracts").select("chain, address, last_block, stream_seen_at").limit(5000);
  const byChain = new Map<string, Array<{ address: string; last_block: number | null; stream_seen_at: string | null }>>();
  for (const m of (monitors || []) as any[]) {
    if (!/^\d+$/.test(m.chain) || !/^0x[0-9a-fA-F]{40}$/.test(m.address)) continue; // EVM only
    byChain.set(m.chain, [...(byChain.get(m.chain) || []), m]);
  }
  const maxRange = opts.maxRange ?? Number(process.env.MONITOR_POLL_MAX_BLOCKS || 500);
  const startLag = opts.startLag ?? 20;
  const streamFresh = (opts.streamFreshSeconds ?? 120) * 1000;
  let logs = 0;
  let alerts = 0;
  const errors: string[] = [];
  for (const [chain, list] of byChain) {
    const url = rpcUrlFor(chain);
    if (!url) continue;
    try {
      const latest = Number.parseInt(await rpc<string>(url, "eth_blockNumber", []), 16);
      const known = list.map((m) => m.last_block).filter((b): b is number => b != null).map(Number);
      const from = known.length ? Math.min(...known) + 1 : latest - startLag;
      if (from > latest) continue;
      // A live stream covers new blocks; polling then only fills gaps older than its freshness window.
      const streaming = list.every((m) => m.stream_seen_at && Date.now() - new Date(m.stream_seen_at).getTime() < streamFresh);
      const to = Math.min(latest, from + maxRange - 1);
      if (streaming && from >= latest - 2) continue;
      const found: RawLog[] = [];
      for (const filter of logFilters(list.map((m) => m.address))) {
        found.push(...(await rpc<RawLog[]>(url, "eth_getLogs", [{ ...filter, fromBlock: hex(from), toBlock: hex(to) }])));
      }
      logs += found.length;
      const res = await ingestLogs(chain, found, { toBlock: to, via: "poll" });
      alerts += res.alerts;
    } catch (e) {
      errors.push(`chain ${chain}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { chains: byChain.size, logs, alerts, errors };
}
