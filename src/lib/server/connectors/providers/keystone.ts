import type { AnchorReceipt, AnchorRequest, AnchorResult, ConnectorAdapter, ConnectorCredentials } from "../types";

/**
 * KeyStone — LESOM Dynamics' hash-anchoring and document verification service (hosted or
 * self-hosted). ChainRivals sends only a SHA-256 hash plus a short label; the evidence itself
 * never leaves ChainRivals. KeyStone anchors the hash on the chains its deployment has
 * enabled (for example Bitcoin and Stellar) and returns receipts anyone can check.
 *
 * Plug and play: install the connector, paste the KeyStone URL and API key, and grant it to
 * Investigator. Any other provider that implements `evidence.anchor` works the same way.
 *
 * API contract used (paths can be overridden in the connector settings):
 *   POST {base}/v1/anchors          { hash, hash_algorithm: "sha256", label, metadata }
 *                                   → { id, status, receipts?: [...], verify_url? }
 *   GET  {base}/v1/anchors/{id}     → { id, status, receipts: [{ chain, network, tx_hash, explorer_url, anchored_at }] }
 *   GET  {base}/v1/verify/{hash}    → 200 { … same … } or 404 when the hash is unknown
 *   GET  {base}/health              → 2xx when reachable
 * Auth: `Authorization: Bearer <api key>`, optional `X-Tenant-Id`. Writes send `Idempotency-Key`.
 */

const DEFAULT_PATHS = {
  anchor: "/v1/anchors",
  status: "/v1/anchors/{id}",
  verify: "/v1/verify/{hash}",
  health: "/health",
};

function base(credentials: ConnectorCredentials): string {
  const raw = (credentials.base_url || "").trim().replace(/\/+$/, "");
  if (!raw) throw new Error("KeyStone URL is required.");
  const url = new URL(raw);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.hostname.endsWith(".localhost");
  if (url.protocol !== "https:" && !(local && process.env.NODE_ENV !== "production")) {
    throw new Error("KeyStone URL must use https.");
  }
  return raw;
}

function path(credentials: ConnectorCredentials, key: keyof typeof DEFAULT_PATHS, vars: Record<string, string> = {}): string {
  const override = (credentials[`${key}_path`] || "").trim();
  let p = override || DEFAULT_PATHS[key];
  for (const [k, v] of Object.entries(vars)) p = p.replace(`{${k}}`, encodeURIComponent(v));
  return p.startsWith("/") ? p : `/${p}`;
}

function headers(credentials: ConnectorCredentials, extra: Record<string, string> = {}): Record<string, string> {
  const h: Record<string, string> = { Accept: "application/json", "User-Agent": "ChainRivals-Investigator/1.0", ...extra };
  if (credentials.api_key) h.Authorization = `Bearer ${credentials.api_key}`;
  if (credentials.tenant_id) h["X-Tenant-Id"] = credentials.tenant_id;
  return h;
}

async function call(credentials: ConnectorCredentials, method: "GET" | "POST", p: string, body?: unknown, extra: Record<string, string> = {}) {
  const response = await fetch(`${base(credentials)}${p}`, {
    method,
    headers: headers(credentials, body ? { "Content-Type": "application/json", ...extra } : extra),
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { response, json };
}

const STATUS: Record<string, AnchorResult["status"]> = {
  submitted: "submitted",
  queued: "submitted",
  received: "submitted",
  pending: "pending",
  processing: "pending",
  confirming: "pending",
  anchored: "anchored",
  confirmed: "anchored",
  complete: "anchored",
  completed: "anchored",
  verified: "anchored",
  failed: "failed",
  error: "failed",
  rejected: "failed",
};

/** Accepts KeyStone's shape and the usual variants (camelCase, `anchors`/`proofs`, nested `data`). */
export function parseKeystoneAnchor(raw: any): AnchorResult {
  const d = raw?.data && typeof raw.data === "object" && !Array.isArray(raw.data) ? raw.data : raw || {};
  const list: any[] = Array.isArray(d.receipts) ? d.receipts : Array.isArray(d.anchors) ? d.anchors : Array.isArray(d.proofs) ? d.proofs : [];
  const receipts: AnchorReceipt[] = list
    .filter((r) => r && typeof r === "object")
    .map((r) => ({
      chain: String(r.chain ?? r.blockchain ?? r.ledger ?? "unknown"),
      network: r.network ? String(r.network) : undefined,
      txHash: r.tx_hash ?? r.txHash ?? r.transaction_hash ?? r.txid ?? undefined,
      explorerUrl: r.explorer_url ?? r.explorerUrl ?? r.url ?? undefined,
      blockTime: r.anchored_at ?? r.anchoredAt ?? r.block_time ?? r.timestamp ?? undefined,
      status: r.status ? String(r.status) : undefined,
    }));
  const rawStatus = String(d.status ?? (receipts.length ? "anchored" : "submitted")).toLowerCase();
  let status = STATUS[rawStatus] ?? "pending";
  if (status === "anchored" && receipts.length === 0) status = "pending";
  return {
    externalId: d.id != null ? String(d.id) : d.anchor_id != null ? String(d.anchor_id) : d.anchorId != null ? String(d.anchorId) : null,
    status,
    receipts,
    verifyUrl: d.verify_url ?? d.verifyUrl ?? null,
    error: d.error ? String(d.error) : undefined,
  };
}

function httpError(prefix: string, response: Response, json: any): Error {
  const detail = json?.error?.message || json?.error || json?.message;
  if (response.status === 401 || response.status === 403) return new Error(`${prefix}: KeyStone refused the API key (HTTP ${response.status}).`);
  return new Error(`${prefix}: HTTP ${response.status}${detail ? ` — ${String(detail).slice(0, 200)}` : ""}`);
}

export const keystoneAdapter: ConnectorAdapter = {
  manifest: {
    id: "keystone",
    name: "KeyStone",
    tagline: "Anchor evidence hashes on public blockchains",
    description:
      "Notarise case evidence with KeyStone by LESOM Dynamics. ChainRivals sends only SHA-256 hashes: the head of each case's evidence ledger and every signed report export. KeyStone anchors them on its enabled chains and returns receipts, so anyone can prove the record existed, unchanged, at that time. Works with hosted KeyStone or your own self-hosted deployment.",
    category: "evidence",
    icon: "Stamp",
    publisher: "LESOM Dynamics",
    authKind: "api_key",
    scope: "org",
    featured: true,
    capabilities: [
      { id: "evidence.anchor", label: "Anchor hashes", description: "Ledger heads and signed report exports are anchored automatically" },
      { id: "evidence.verify", label: "Verify hashes", description: "Look up whether a hash was anchored, and where" },
    ],
    compatibleModules: ["investigator", "watchtower"],
    docsUrl: "https://lesom-dynamics.africa",
    setupHints: [
      "Create an API key in KeyStone for this workspace (tenant).",
      "Grant the connector to Investigator. New ledger heads and report exports are then anchored without further setup.",
      "Self-hosted KeyStone with different routes: set the optional path fields ({id} and {hash} are filled in).",
    ],
    credentialFields: [
      { key: "base_url", label: "KeyStone URL", type: "url", required: true, placeholder: "https://keystone.example.com" },
      { key: "api_key", label: "API key", type: "password", required: true, placeholder: "ks_live_…" },
      { key: "tenant_id", label: "Tenant ID (optional)", type: "text", placeholder: "chainrivals" },
      { key: "anchor_path", label: "Anchor path (optional)", type: "text", placeholder: DEFAULT_PATHS.anchor },
      { key: "status_path", label: "Status path (optional)", type: "text", placeholder: DEFAULT_PATHS.status },
      { key: "verify_path", label: "Verify path (optional)", type: "text", placeholder: DEFAULT_PATHS.verify },
    ],
  },
  validateConfig(_config, credentials) {
    if (!credentials.base_url) return "KeyStone URL is required.";
    if (!credentials.api_key) return "API key is required.";
    try {
      base(credentials);
    } catch (e: any) {
      return e?.message || "Invalid KeyStone URL.";
    }
    return null;
  },
  async healthCheck(credentials) {
    try {
      const { response } = await call(credentials, "GET", path(credentials, "health"));
      if (response.ok) {
        // Reachable; prove the key works with a lookup that changes nothing.
        const probe = await call(credentials, "GET", path(credentials, "verify", { hash: "0".repeat(64) }));
        if (probe.response.status === 401 || probe.response.status === 403) {
          return { ok: false, health: "error", message: "KeyStone is reachable but refused the API key." };
        }
        return { ok: true, health: "healthy", message: "KeyStone reachable and the API key is accepted." };
      }
      return { ok: false, health: "degraded", message: `KeyStone health endpoint returned HTTP ${response.status}.` };
    } catch (error: any) {
      return { ok: false, health: "error", message: error?.message || "KeyStone is not reachable." };
    }
  },
  async anchor(request: AnchorRequest, credentials) {
    if (!/^[0-9a-f]{64}$/.test(request.sha256)) throw new Error("Anchor needs a lowercase hex SHA-256.");
    const { response, json } = await call(
      credentials,
      "POST",
      path(credentials, "anchor"),
      { hash: request.sha256, hash_algorithm: "sha256", label: request.label.slice(0, 200), metadata: request.metadata },
      { "Idempotency-Key": request.idempotencyKey },
    );
    if (!response.ok && response.status !== 409) throw httpError("Anchor failed", response, json);
    const parsed = parseKeystoneAnchor(json);
    if (!parsed.externalId && response.status === 409) {
      // Already anchored: fetch the existing record by hash.
      const existing = await keystoneAdapter.verifyHash!(request.sha256, credentials, {});
      if (existing) return existing;
    }
    return parsed;
  },
  async anchorStatus(externalId, credentials) {
    const { response, json } = await call(credentials, "GET", path(credentials, "status", { id: externalId }));
    if (!response.ok) throw httpError("Anchor status failed", response, json);
    const parsed = parseKeystoneAnchor(json);
    return { ...parsed, externalId: parsed.externalId ?? externalId };
  },
  async verifyHash(sha256, credentials) {
    const { response, json } = await call(credentials, "GET", path(credentials, "verify", { hash: sha256 }));
    if (response.status === 404) return null;
    if (!response.ok) throw httpError("Verify failed", response, json);
    return parseKeystoneAnchor(json);
  },
};
