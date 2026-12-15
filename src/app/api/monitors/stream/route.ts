import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { ingestLogs } from "@/lib/server/monitorStream/ingest";
import { logFilters, type RawLog } from "@/lib/server/monitorStream/rules";
import { rpcUrlFor, wsUrlFor } from "@/lib/server/monitorStream/poll";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * Endpoint for the real-time monitor worker (scripts/monitor-stream.mjs).
 * Auth: Authorization: Bearer $MONITOR_STREAM_SECRET (falls back to CRON_SECRET).
 *   GET  → which chains to subscribe to, their filters and where each chain's scan has reached
 *   POST → { chain, logs: [...], toBlock? } raw eth logs; alerts are recorded and owners notified
 */
function authorized(request: Request) {
  const secret = process.env.MONITOR_STREAM_SECRET || process.env.CRON_SECRET;
  if (!secret) return false;
  return request.headers.get("authorization") === `Bearer ${secret}`;
}

export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
  const { data } = await admin.from("monitored_contracts").select("chain, address, last_block").limit(5000);
  const byChain = new Map<string, { addresses: Set<string>; fromBlock: number | null }>();
  for (const m of (data || []) as any[]) {
    if (!/^\d+$/.test(m.chain) || !/^0x[0-9a-fA-F]{40}$/.test(m.address)) continue;
    const cur = byChain.get(m.chain) ?? { addresses: new Set<string>(), fromBlock: null };
    cur.addresses.add(m.address.toLowerCase());
    if (m.last_block != null) cur.fromBlock = cur.fromBlock == null ? Number(m.last_block) : Math.min(cur.fromBlock, Number(m.last_block));
    byChain.set(m.chain, cur);
  }
  return NextResponse.json({
    chains: [...byChain.entries()].map(([chain, v]) => ({
      chain,
      wsUrl: wsUrlFor(chain),
      httpUrl: rpcUrlFor(chain),
      fromBlock: v.fromBlock,
      filters: logFilters([...v.addresses]),
    })),
  });
}

export async function POST(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  let body: { chain?: string; logs?: RawLog[]; toBlock?: number };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (!body.chain || !/^\d+$/.test(body.chain) || !Array.isArray(body.logs)) return NextResponse.json({ error: "chain and logs are required." }, { status: 400 });
  const logs = body.logs
    .slice(0, 5000)
    .filter((l) => l && typeof l.address === "string" && Array.isArray(l.topics) && typeof l.transactionHash === "string");
  const result = await ingestLogs(body.chain, logs, { via: "stream", toBlock: typeof body.toBlock === "number" ? body.toBlock : undefined });
  return NextResponse.json(result);
}
