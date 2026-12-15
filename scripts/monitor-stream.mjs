#!/usr/bin/env node
/**
 * ChainRivals real-time monitor worker.
 *
 * Holds WebSocket subscriptions (eth_subscribe "logs") for every monitored contract and
 * forwards matching logs to your ChainRivals deployment within seconds, instead of waiting for
 * the scheduled poll. Serverless hosts cannot keep sockets open, so this runs as a small
 * always-on process: a container, a VM, a Compute machine, or `node` on any server.
 *
 * No dependencies (Node 22+ has fetch and WebSocket built in).
 *
 *   CHAINRIVALS_URL=https://your-deployment  MONITOR_STREAM_SECRET=…  node scripts/monitor-stream.mjs
 *
 * WebSocket endpoints come from the deployment (MONITOR_WS_URL_<chainId> set there), or can be
 * given here the same way. Chains without one are covered by the deployment's polling.
 *
 * Gaps: on every (re)connect the worker first reads logs since the last block it delivered
 * (eth_getLogs over HTTP), so a dropped socket loses nothing. Duplicates are ignored server-side.
 */

const BASE = (process.env.CHAINRIVALS_URL || "").replace(/\/$/, "");
const SECRET = process.env.MONITOR_STREAM_SECRET || process.env.CRON_SECRET || "";
const REFRESH_MS = Number(process.env.MONITOR_STREAM_REFRESH_MS || 60_000);
const FLUSH_MS = Number(process.env.MONITOR_STREAM_FLUSH_MS || 2_000);
const BACKFILL_MAX = Number(process.env.MONITOR_STREAM_BACKFILL_BLOCKS || 2_000);

if (!BASE || !SECRET) {
  console.error("Set CHAINRIVALS_URL and MONITOR_STREAM_SECRET (or CRON_SECRET).");
  process.exit(1);
}
if (typeof WebSocket === "undefined") {
  console.error("This worker needs Node 22 or newer (built-in WebSocket).");
  process.exit(1);
}

const log = (...a) => console.log(new Date().toISOString(), ...a);
const hex = (n) => `0x${n.toString(16)}`;
const auth = { authorization: `Bearer ${SECRET}` };

/** chain → { key, ws, buffer, lastBlock, retry, timer } */
const chains = new Map();

async function fetchConfig() {
  const res = await fetch(`${BASE}/api/monitors/stream`, { headers: auth, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`config: HTTP ${res.status}`);
  return (await res.json()).chains || [];
}

async function deliver(chain, logs, toBlock) {
  if (!logs.length && toBlock == null) return;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(`${BASE}/api/monitors/stream`, {
        method: "POST",
        headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({ chain, logs, toBlock }),
        signal: AbortSignal.timeout(25_000),
      });
      if (res.ok) {
        const body = await res.json();
        if (body.alerts) log(`chain ${chain}: ${body.alerts} new alert(s)`);
        return;
      }
      throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      log(`chain ${chain}: delivery failed (${e.message}), retrying`);
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

async function httpRpc(url, method, params) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(20_000) });
  const body = await res.json();
  if (body.error) throw new Error(body.error.message || "rpc error");
  return body.result;
}

async function backfill(cfg, state) {
  if (!cfg.httpUrl) return;
  const latest = Number.parseInt(await httpRpc(cfg.httpUrl, "eth_blockNumber", []), 16);
  let from = (state.lastBlock ?? cfg.fromBlock ?? latest - 5) + 1;
  if (latest - from > BACKFILL_MAX) from = latest - BACKFILL_MAX;
  while (from <= latest) {
    const to = Math.min(latest, from + 499);
    const logs = [];
    for (const f of cfg.filters) logs.push(...(await httpRpc(cfg.httpUrl, "eth_getLogs", [{ ...f, fromBlock: hex(from), toBlock: hex(to) }])));
    await deliver(cfg.chain, logs, to);
    state.lastBlock = to;
    from = to + 1;
  }
}

function connect(cfg) {
  const key = JSON.stringify([cfg.wsUrl, cfg.filters]);
  const existing = chains.get(cfg.chain);
  if (existing && existing.key === key && existing.ws && existing.ws.readyState <= 1) return;
  if (existing?.ws) existing.ws.close();
  const state = existing ?? { buffer: [], lastBlock: null, retry: 0 };
  state.key = key;
  chains.set(cfg.chain, state);

  backfill(cfg, state)
    .catch((e) => log(`chain ${cfg.chain}: backfill failed (${e.message})`))
    .finally(() => {
      const ws = new WebSocket(cfg.wsUrl);
      state.ws = ws;
      ws.onopen = () => {
        state.retry = 0;
        cfg.filters.forEach((f, i) => ws.send(JSON.stringify({ jsonrpc: "2.0", id: i + 1, method: "eth_subscribe", params: ["logs", f] })));
        log(`chain ${cfg.chain}: streaming (${cfg.filters[0].address.length} contract(s))`);
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString());
          if (msg.method === "eth_subscription" && msg.params?.result) {
            const l = msg.params.result;
            state.buffer.push(l);
            const b = Number.parseInt(l.blockNumber, 16);
            if (Number.isFinite(b)) state.lastBlock = Math.max(state.lastBlock ?? 0, b - 1); // block may still have more logs
          } else if (msg.error) {
            log(`chain ${cfg.chain}: ${msg.error.message}`);
          }
        } catch {
          /* ignore malformed frames */
        }
      };
      ws.onclose = () => {
        if (state.stopped) return;
        const delay = Math.min(60_000, 1000 * 2 ** state.retry++);
        log(`chain ${cfg.chain}: socket closed, reconnecting in ${Math.round(delay / 1000)}s`);
        setTimeout(() => connect(cfg), delay);
      };
      ws.onerror = () => ws.close();
    });
}

setInterval(() => {
  for (const [chain, state] of chains) {
    if (!state.buffer.length) continue;
    const logs = state.buffer.splice(0);
    void deliver(chain, logs, state.lastBlock ?? undefined);
  }
}, FLUSH_MS);

async function refresh() {
  try {
    const cfgs = await fetchConfig();
    for (const c of cfgs) {
      const wsUrl = c.wsUrl || process.env[`MONITOR_WS_URL_${c.chain}`];
      const httpUrl = c.httpUrl || process.env[`MONITOR_RPC_URL_${c.chain}`];
      if (!wsUrl) continue;
      connect({ ...c, wsUrl, httpUrl });
    }
    const wanted = new Set(cfgs.map((c) => c.chain));
    for (const [chain, state] of chains) {
      if (!wanted.has(chain)) {
        state.stopped = true;
        state.ws?.close();
        chains.delete(chain);
      }
    }
    if (![...chains.keys()].length) log("no chain has a WebSocket endpoint yet; set MONITOR_WS_URL_<chainId>");
  } catch (e) {
    log(`config refresh failed: ${e.message}`);
  }
}

await refresh();
setInterval(refresh, REFRESH_MS);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(0));
