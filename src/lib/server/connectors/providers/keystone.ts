import type { AnchorReceipt, AnchorRequest, AnchorResult, ConnectorAdapter, ConnectorCredentials } from "../types";

/**
 * KeyStone — LESOM Dynamics' hash-anchoring and verification service (hosted or self-hosted;
 * github.com/Isomkevin/KeyStone). ChainRivals sends only a SHA-256 fingerprint and a short
 * label; the evidence itself never leaves ChainRivals.
 *
 * Plug and play: install the connector with the KeyStone API URL and an API key (scope
 * `records:write`), grant it to Investigator, done. Any other provider that implements
 * `evidence.anchor` works the same way.
 *
 * KeyStone API used:
 *   POST {api}/v1/records      { fingerprint, title, metadata, visibility, externalRef, anchor? }
 *                              → 201 new / 200 existing (idempotent by externalRef); record shape below
 *   GET  {api}/v1/records/{id} → { id, status: pending|submitted|anchored|revoked,
 *                                  anchor: { chain, network, txid, explorerUrl, timestamp } | null }
 *   POST {api}/v1/verify       { fingerprint } → { verdict, matches: [{ verdict, record }] }
 *   GET  {api}/health
 * Auth: `Authorization: Bearer ks_live_…`. A platform key (scope `orgs:manage`) acting for one of
 * its managed organizations sends `X-KeyStone-Org` (the org's id, slug or externalRef).
 * Each record is anchored on one network; list several in "Anchor networks" to anchor on each.
 */

function apiBase(credentials: ConnectorCredentials): string {
  const raw = (credentials.base_url || "").trim().replace(/\/+$/, "");
  if (!raw) throw new Error("KeyStone API URL is required.");
  const url = new URL(raw);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.hostname.endsWith(".localhost");
  if (url.protocol !== "https:" && !(local && process.env.NODE_ENV !== "production")) {
    throw new Error("KeyStone API URL must use https.");
  }
  return raw;
}

function headers(credentials: ConnectorCredentials, extra: Record<string, string> = {}): Record<string, string> {
  const h: Record<string, string> = { Accept: "application/json", "User-Agent": "ChainRivals-Investigator/1.0", ...extra };
  if (credentials.api_key) h.Authorization = `Bearer ${credentials.api_key}`;
  const org = (credentials.org || credentials.tenant_id || "").trim();
  if (org) h["X-KeyStone-Org"] = org;
  return h;
}

async function call(credentials: ConnectorCredentials, method: "GET" | "POST", path: string, body?: unknown) {
  const response = await fetch(`${apiBase(credentials)}${path}`, {
    method,
    headers: headers(credentials, body ? { "Content-Type": "application/json" } : {}),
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

function httpError(prefix: string, response: Response, json: any): Error {
  const detail = json?.error?.message || json?.message || json?.error;
  if (response.status === 401) return new Error(`${prefix}: KeyStone refused the API key (HTTP 401).`);
  if (response.status === 403) return new Error(`${prefix}: the KeyStone key lacks a scope or the organization (HTTP 403)${detail ? ` — ${String(detail).slice(0, 160)}` : ""}.`);
  return new Error(`${prefix}: HTTP ${response.status}${detail ? ` — ${String(detail).slice(0, 200)}` : ""}`);
}

export function targetsOf(credentials: ConnectorCredentials): Array<string | null> {
  const list = (credentials.anchor_targets || "")
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length ? [...new Set(list)].slice(0, 5) : [null]; // null = the organization's default network
}

/** One KeyStone record (publicShape) → our receipt and status. */
export function parseKeystoneRecord(rec: any): { id: string | null; status: AnchorResult["status"]; receipt: AnchorReceipt | null } {
  const a = rec?.anchor;
  const receipt: AnchorReceipt | null =
    a && a.txid
      ? {
          chain: String(a.chain ?? "unknown"),
          network: a.network ? String(a.network) : undefined,
          txHash: String(a.txid),
          explorerUrl: a.explorerUrl ?? undefined,
          blockTime: a.timestamp ?? undefined,
          status: "anchored",
        }
      : null;
  const s = String(rec?.status ?? "pending");
  const status: AnchorResult["status"] = s === "anchored" && receipt ? "anchored" : s === "revoked" ? "failed" : s === "submitted" ? "submitted" : "pending";
  return { id: rec?.id != null ? String(rec.id) : null, status, receipt };
}

/** Several records (one per network) → one result: anchored only when all are. */
function combine(parts: Array<ReturnType<typeof parseKeystoneRecord>>, credentials: ConnectorCredentials, error?: string): AnchorResult {
  const ids = parts.map((p) => p.id).filter(Boolean) as string[];
  const statuses = parts.map((p) => p.status);
  const status: AnchorResult["status"] = statuses.includes("failed")
    ? "failed"
    : statuses.every((s) => s === "anchored")
      ? "anchored"
      : statuses.some((s) => s === "submitted" || s === "anchored")
        ? "submitted"
        : "pending";
  const web = (credentials.web_url || "").trim().replace(/\/+$/, "");
  return {
    externalId: ids.length ? ids.join(",") : null,
    status,
    receipts: parts.map((p) => p.receipt).filter(Boolean) as AnchorReceipt[],
    verifyUrl: ids[0] ? (web ? `${web}/r/${ids[0]}` : `${apiBase(credentials)}/v1/records/${ids[0]}/proof`) : null,
    error,
  };
}

export const keystoneAdapter: ConnectorAdapter = {
  manifest: {
    id: "keystone",
    name: "KeyStone",
    tagline: "Anchor evidence fingerprints on public blockchains",
    description:
      "Notarise case evidence with KeyStone by LESOM Dynamics. ChainRivals sends only SHA-256 fingerprints: the head of each case's evidence ledger and every signed report export. KeyStone records them privately for your organization and anchors them on the networks it has enabled (Bitcoin, Stellar and others), with proofs anyone can check. Works with hosted or self-hosted KeyStone.",
    category: "evidence",
    icon: "Stamp",
    publisher: "LESOM Dynamics",
    authKind: "api_key",
    scope: "org",
    featured: true,
    capabilities: [
      { id: "evidence.anchor", label: "Anchor fingerprints", description: "Ledger heads and signed report exports are anchored automatically" },
      { id: "evidence.verify", label: "Verify fingerprints", description: "Look up whether a fingerprint was anchored, and where" },
    ],
    compatibleModules: ["investigator", "watchtower"],
    docsUrl: "https://lesom-dynamics.africa",
    setupHints: [
      "In KeyStone, create an API key with the records:write scope (Account → API keys).",
      "Platform key (orgs:manage)? Put the managed organization's id, slug or externalRef in Organization.",
      "Grant the connector to Investigator. New ledger heads and report exports are then anchored without further setup.",
    ],
    credentialFields: [
      { key: "base_url", label: "KeyStone API URL", type: "url", required: true, placeholder: "https://api.keystone.example" },
      { key: "api_key", label: "API key", type: "password", required: true, placeholder: "ks_live_…" },
      { key: "org", label: "Organization (platform keys only)", type: "text", placeholder: "chainrivals or workspace:42" },
      { key: "anchor_targets", label: "Anchor networks (optional)", type: "text", placeholder: "stellar, bitcoin — empty = the organization's default" },
      { key: "web_url", label: "KeyStone web URL for proof links (optional)", type: "url", placeholder: "https://keystone.example" },
    ],
  },
  validateConfig(_config, credentials) {
    if (!credentials.base_url) return "KeyStone API URL is required.";
    if (!credentials.api_key) return "API key is required.";
    if (!/^ks_/.test(credentials.api_key.trim())) return "KeyStone API keys start with ks_.";
    try {
      apiBase(credentials);
    } catch (e: any) {
      return e?.message || "Invalid KeyStone URL.";
    }
    return null;
  },
  async healthCheck(credentials) {
    try {
      const { response, json } = await call(credentials, "GET", "/health");
      if (!response.ok) return { ok: false, health: "degraded", message: `KeyStone health endpoint returned HTTP ${response.status}.` };
      // Prove the key with a read that changes nothing.
      const probe = await call(credentials, "GET", "/v1/records?limit=1");
      if (probe.response.status === 401) return { ok: false, health: "error", message: "KeyStone is reachable but refused the API key." };
      const networks = Array.isArray(json?.adapters) ? ` Networks: ${json.adapters.slice(0, 6).join(", ")}.` : "";
      if (probe.response.status === 403) {
        return { ok: true, health: "degraded", message: `KeyStone accepted the key, but it cannot list records (records:read) or act for that organization. Anchoring still works if the key has records:write.${networks}` };
      }
      return { ok: true, health: "healthy", message: `KeyStone reachable and the API key is accepted.${networks}` };
    } catch (error: any) {
      return { ok: false, health: "error", message: error?.message || "KeyStone is not reachable." };
    }
  },
  async anchor(request: AnchorRequest, credentials) {
    if (!/^[0-9a-f]{64}$/.test(request.sha256)) throw new Error("Anchor needs a lowercase hex SHA-256.");
    const parts = [];
    for (const target of targetsOf(credentials)) {
      const { response, json } = await call(credentials, "POST", "/v1/records", {
        fingerprint: request.sha256,
        title: request.label.slice(0, 300),
        metadata: request.metadata,
        visibility: "private",
        externalRef: `${request.idempotencyKey}${target ? `:${target}` : ""}`.slice(0, 200),
        ...(target ? { anchor: target } : {}),
      });
      if (!response.ok) throw httpError(`Anchor failed${target ? ` (${target})` : ""}`, response, json);
      parts.push(parseKeystoneRecord(json));
    }
    return combine(parts, credentials);
  },
  async anchorStatus(externalId, credentials) {
    const parts = [];
    for (const id of externalId.split(",").filter(Boolean)) {
      const { response, json } = await call(credentials, "GET", `/v1/records/${encodeURIComponent(id)}`);
      if (!response.ok) throw httpError("Anchor status failed", response, json);
      parts.push(parseKeystoneRecord(json));
    }
    return combine(parts, credentials);
  },
  async verifyHash(sha256, credentials) {
    const { response, json } = await call(credentials, "POST", "/v1/verify", { fingerprint: sha256 });
    if (!response.ok) throw httpError("Verify failed", response, json);
    const matches: any[] = Array.isArray(json?.matches) ? json.matches : [];
    if (json?.verdict === "not_found" || !matches.length) return null;
    return combine(matches.map((m) => parseKeystoneRecord(m.record)), credentials);
  },
};
