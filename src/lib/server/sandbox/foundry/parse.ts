export type ForgeTestStatus = "Success" | "Failure" | "Skipped" | string;

export interface ForgeTestSummary {
  contract: string;
  name: string;
  status: ForgeTestStatus;
  reason: string | null;
  gasUsed: number | null;
  logs: string[];
  /** Compact call trace of the execution (cheatcode calls omitted). */
  trace: string[];
  counterexample: unknown;
}

const CHEATCODE = "0x7109709ecfa91a80626ff3989d68f67f5b1dd12d";
const CONSOLE = "0x000000000000000000636f6e736f6c652e6c6f67";
const MAX_TRACE_LINES = 60;

function short(hex: string | undefined | null, n = 10) {
  if (!hex) return "";
  return hex.length > n ? hex.slice(0, n) : hex;
}

function summarizeTrace(traces: any[]): string[] {
  const out: string[] = [];
  for (const entry of traces || []) {
    const [kind, body] = Array.isArray(entry) ? entry : [null, entry];
    if (kind && kind !== "Execution") continue;
    for (const node of body?.arena || []) {
      const t = node?.trace;
      if (!t) continue;
      const addr = String(t.address || "").toLowerCase();
      if (addr === CHEATCODE || addr === CONSOLE) continue;
      const value = t.value && t.value !== "0x0" ? ` value=${BigInt(t.value).toString()}` : "";
      const label = t.decoded?.label || addr;
      const fn = t.decoded?.call_data?.signature || short(t.data);
      out.push(`${"  ".repeat(Math.min(t.depth || 0, 8))}${t.kind || "CALL"} ${label}::${fn}${value} → ${t.success ? "ok" : `revert(${t.status || "?"})`} gas=${t.gas_used ?? "?"}`);
      if (out.length >= MAX_TRACE_LINES) return [...out, "…trace truncated"];
    }
  }
  return out;
}

/** Parse `forge test --json` output. Returns null when stdout is not forge JSON (e.g. compile error). */
export function parseForgeJson(stdout: string): ForgeTestSummary[] | null {
  const text = (stdout || "").trim();
  if (!text.startsWith("{")) return null;
  let data: Record<string, any>;
  try {
    data = JSON.parse(text);
  } catch {
    // forge may print one JSON object per line in some versions; take the last parseable one.
    const lines = text.split("\n").reverse();
    const found = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).find(Boolean);
    if (!found) return null;
    data = found;
  }
  const tests: ForgeTestSummary[] = [];
  for (const [contract, suite] of Object.entries(data)) {
    for (const [name, r] of Object.entries<any>(suite?.test_results || {})) {
      const gas = r?.kind?.Unit?.gas ?? r?.kind?.Fuzz?.mean_gas ?? null;
      tests.push({
        contract,
        name,
        status: r?.status ?? "Unknown",
        reason: r?.reason ?? null,
        gasUsed: typeof gas === "number" ? gas : null,
        logs: Array.isArray(r?.decoded_logs) ? r.decoded_logs.slice(0, 50).map(String) : [],
        trace: summarizeTrace(r?.traces || []),
        counterexample: r?.counterexample ?? null,
      });
    }
  }
  return tests;
}

export interface BalanceChange {
  address: string;
  /** "native" or the ERC-20 contract address */
  asset: string;
  /** Signed integer string in the asset's base units */
  delta: string;
}

/**
 * Turn tx_replay logs ("address: 0x…", "native_delta_wei: -5", "token: 0x…", "token_delta: 7")
 * into structured balance changes. Zero deltas are dropped.
 */
export function parseReplayDeltas(logs: string[]): BalanceChange[] {
  const out: BalanceChange[] = [];
  let address: string | null = null;
  let token: string | null = null;
  for (const raw of logs || []) {
    const m = String(raw).match(/^\s*([a-z_]+):\s*(-?[0-9a-fA-Fx]+)\s*$/);
    if (!m) continue;
    const [, key, value] = m;
    if (key === "address") {
      address = value;
      token = null;
    } else if (key === "native_delta_wei" && address) {
      if (value !== "0") out.push({ address, asset: "native", delta: value });
    } else if (key === "token") {
      token = value;
    } else if (key === "token_delta" && address && token) {
      if (value !== "0") out.push({ address, asset: token, delta: value });
    }
  }
  return out;
}
