import { createHmac, timingSafeEqual } from "node:crypto";
import { CHAINS_BY_ID } from "@/adapters/registry";
import { hostOf, isPrivateHost } from "./egress";

/**
 * Read-only JSON-RPC relay for sandboxes.
 *
 * Untrusted code in a sandbox needs chain state to fork from, but must never see
 * the ChainRivals RPC provider key or be able to broadcast transactions. In relay
 * mode the sandbox gets a short-lived, run-scoped URL on ChainRivals
 * (/api/sandbox/rpc/<token>) and its egress is locked to the ChainRivals host;
 * the relay forwards only read methods to the real upstream.
 */

export const READ_METHODS = new Set([
  "eth_chainId",
  "net_version",
  "web3_clientVersion",
  "eth_blockNumber",
  "eth_getBlockByNumber",
  "eth_getBlockByHash",
  "eth_getBlockReceipts",
  "eth_getBalance",
  "eth_getCode",
  "eth_getStorageAt",
  "eth_getTransactionCount",
  "eth_getTransactionByHash",
  "eth_getTransactionByBlockNumberAndIndex",
  "eth_getTransactionByBlockHashAndIndex",
  "eth_getTransactionReceipt",
  "eth_getLogs",
  "eth_getProof",
  "eth_call",
  "eth_estimateGas",
  "eth_gasPrice",
  "eth_maxPriorityFeePerGas",
  "eth_feeHistory",
  "eth_createAccessList",
]);

const MAX_BODY_BYTES = 1_000_000;
const MAX_BATCH = 50;
const MAX_REQUESTS_PER_TOKEN = 25_000;
const usage = new Map<string, number>();

interface RelayClaims {
  /** run id */
  r: string;
  /** chain id */
  c: string;
  /** expiry, unix seconds */
  e: number;
}

function relaySecret(): string | null {
  const raw =
    process.env.SANDBOX_RELAY_SECRET ||
    process.env.CONNECTORS_ENCRYPTION_KEY ||
    process.env.WALLET_AUTH_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "";
  if (!raw) return null;
  return createHmac("sha256", "chainrivals-sandbox-relay").update(raw).digest("hex");
}

const b64 = (buf: Buffer | string) => Buffer.from(buf).toString("base64url");

export function signRelayToken(runId: string, chainId: string, ttlSec = 900, nowSec = Math.floor(Date.now() / 1000)): string | null {
  const secret = relaySecret();
  if (!secret) return null;
  const payload = b64(JSON.stringify({ r: runId, c: chainId, e: nowSec + ttlSec } satisfies RelayClaims));
  const sig = b64(createHmac("sha256", secret).update(payload).digest());
  return `${payload}.${sig}`;
}

export function verifyRelayToken(token: string, nowSec = Math.floor(Date.now() / 1000)): RelayClaims | null {
  const secret = relaySecret();
  if (!secret || !token || token.length > 512) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = Buffer.from(b64(createHmac("sha256", secret).update(payload).digest()));
  const given = Buffer.from(sig);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as RelayClaims;
    if (!claims?.r || !claims?.c || typeof claims.e !== "number" || claims.e < nowSec) return null;
    return claims;
  } catch {
    return null;
  }
}

/** Upstream RPC for forking. Prefer a dedicated archive endpoint per chain. */
export function resolveUpstreamRpc(chainId: string): string | null {
  const specific = process.env[`SANDBOX_RPC_URL_${chainId}`]?.trim();
  if (specific) return specific;
  return CHAINS_BY_ID[chainId]?.rpcUrl || null;
}

export function appBaseUrl(): string | null {
  const raw = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "");
  return raw ? raw.replace(/\/$/, "") : null;
}

export type RpcAccessMode = "relay" | "direct";

export interface RpcAccess {
  mode: RpcAccessMode;
  /** URL the sandbox uses as --fork-url */
  forkUrl: string;
  /** The only host the sandbox must reach while untrusted code runs */
  egressHost: string;
  notes: string[];
}

/**
 * Decide how the sandbox reaches chain state.
 * SANDBOX_RPC_MODE=relay|direct|auto (default auto: relay when ChainRivals is publicly reachable over HTTPS).
 */
export function resolveRpcAccess(chainId: string, runId: string): RpcAccess | { error: string } {
  const upstream = resolveUpstreamRpc(chainId);
  if (!upstream) return { error: `No RPC configured for chain ${chainId}. Set SANDBOX_RPC_URL_${chainId}.` };

  const mode = (process.env.SANDBOX_RPC_MODE || "auto").toLowerCase();
  // Explicit relay base (e.g. http://watchtower:8080 inside docker compose) wins over the public app URL.
  const explicit = process.env.SANDBOX_RELAY_BASE_URL?.trim().replace(/\/$/, "");
  const app = appBaseUrl();
  const base = explicit || app;
  const baseHost = base ? hostOf(base) : "";
  const relayPossible = Boolean(
    base && baseHost && (explicit || (base.startsWith("https://") && !isPrivateHost(baseHost))),
  );
  const notes: string[] = [];

  if (mode === "relay" || (mode === "auto" && relayPossible)) {
    if (!relayPossible) {
      return { error: "SANDBOX_RPC_MODE=relay needs SANDBOX_RELAY_BASE_URL, or APP_URL as a public https URL the sandbox can reach." };
    }
    const token = signRelayToken(runId, chainId);
    if (!token) return { error: "Sandbox RPC relay needs SANDBOX_RELAY_SECRET (or CONNECTORS_ENCRYPTION_KEY) to sign run tokens." };
    notes.push("RPC: read-only relay through ChainRivals; the provider key never enters the sandbox and broadcasts are blocked.");
    return { mode: "relay", forkUrl: `${base}/api/sandbox/rpc/${token}`, egressHost: baseHost, notes };
  }

  notes.push(
    "RPC: direct mode — the sandbox talks to the upstream RPC itself. Use a key-less or sandbox-scoped endpoint (set APP_URL to a public https URL to enable the read-only relay).",
  );
  return { mode: "direct", forkUrl: upstream, egressHost: hostOf(upstream), notes };
}

export type RelayOutcome = { status: number; body: unknown };

function rpcError(id: unknown, code: number, message: string) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

/** Validate + forward one JSON-RPC request/batch. Pure apart from the upstream fetch. */
export async function relayRpc(token: string, rawBody: string, fetchImpl: typeof fetch = fetch): Promise<RelayOutcome> {
  const claims = verifyRelayToken(token);
  if (!claims) return { status: 401, body: rpcError(null, -32001, "Invalid or expired sandbox RPC token.") };
  if (rawBody.length > MAX_BODY_BYTES) return { status: 413, body: rpcError(null, -32600, "Request too large.") };

  const count = (usage.get(claims.r) || 0) + 1;
  usage.set(claims.r, count);
  if (count > MAX_REQUESTS_PER_TOKEN) return { status: 429, body: rpcError(null, -32005, "Sandbox RPC budget exhausted for this run.") };

  let parsed: any;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { status: 400, body: rpcError(null, -32700, "Parse error.") };
  }
  const batch = Array.isArray(parsed) ? parsed : [parsed];
  if (batch.length === 0 || batch.length > MAX_BATCH) return { status: 400, body: rpcError(null, -32600, `Batch must contain 1-${MAX_BATCH} calls.`) };
  for (const call of batch) {
    if (!call || typeof call.method !== "string") return { status: 400, body: rpcError(call?.id, -32600, "Invalid request.") };
    if (!READ_METHODS.has(call.method)) {
      return { status: 403, body: rpcError(call.id, -32601, `Method ${call.method} is not allowed in the sandbox (read-only relay).`) };
    }
  }

  const upstream = resolveUpstreamRpc(claims.c);
  if (!upstream) return { status: 503, body: rpcError(null, -32603, "Upstream RPC not configured.") };
  const res = await fetchImpl(upstream, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: rawBody,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  try {
    return { status: res.status, body: JSON.parse(text) };
  } catch {
    return { status: 502, body: rpcError(null, -32603, `Upstream returned non-JSON (HTTP ${res.status}).`) };
  }
}
