import { inflateSync } from "node:zlib";
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { base58, base64 } from "@scure/base";

const UPGRADEABLE_LOADER = "BPFLoaderUpgradeab1e11111111111111111111111";
const IDL_TEXT_LIMIT = 30_000;

const DEFAULT_RPCS: Record<string, string> = {
  "solana:mainnet": "https://api.mainnet-beta.solana.com",
  "solana:devnet": "https://api.devnet.solana.com",
};

/** Server-side RPC for a Solana cluster; a dedicated provider URL avoids the public endpoint's rate limits. */
export function solanaRpcUrl(chain: string): string {
  if (chain === "solana:devnet") return process.env.SOLANA_DEVNET_RPC_URL || DEFAULT_RPCS["solana:devnet"];
  return process.env.SOLANA_MAINNET_RPC_URL || DEFAULT_RPCS["solana:mainnet"];
}

async function solanaRpc(url: string, method: string, params: unknown[]): Promise<any> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Solana RPC returned HTTP ${response.status}.`);
  const data = await response.json();
  if (data?.error) throw new Error(`Solana RPC error: ${data.error.message ?? "unknown"}`);
  return data.result;
}

const utf8 = (s: string) => new TextEncoder().encode(s);

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) { out.set(p, offset); offset += p.length; }
  return out;
}

function isOnCurve(bytes: Uint8Array): boolean {
  try {
    ed25519.Point.fromBytes(bytes, true);
    return true;
  } catch {
    return false;
  }
}

/** Solana `find_program_address`. */
export function findProgramAddress(seeds: Uint8Array[], programId: Uint8Array): Uint8Array {
  for (let bump = 255; bump >= 0; bump--) {
    const hash = sha256(concat(...seeds, Uint8Array.of(bump), programId, utf8("ProgramDerivedAddress")));
    if (!isOnCurve(hash)) return hash;
  }
  throw new Error("Unable to find a viable program address.");
}

/** Address of the Anchor IDL account: create_with_seed(find_program_address([], program), "anchor:idl", program). */
export function anchorIdlAddress(programId: string): string {
  const program = base58.decode(programId);
  const base = findProgramAddress([], program);
  return base58.encode(sha256(concat(base, utf8("anchor:idl"), program)));
}

/** Anchor IDL account layout: 8-byte discriminator, 32-byte authority, u32 length, zlib-compressed JSON. */
export function decodeAnchorIdl(data: Uint8Array): unknown {
  if (data.length < 44) return null;
  const length = new DataView(data.buffer, data.byteOffset + 40, 4).getUint32(0, true);
  const compressed = data.subarray(44, 44 + length);
  return JSON.parse(inflateSync(compressed).toString("utf8"));
}

/** ProgramData header: u32 tag (3), u64 last-deploy slot, Option<Pubkey> upgrade authority. */
export function decodeProgramDataHeader(data: Uint8Array): { slot: number; upgradeAuthority: string | null } | null {
  if (data.length < 13) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  if (view.getUint32(0, true) !== 3) return null;
  const slot = Number(view.getBigUint64(4, true));
  const upgradeAuthority = data[12] === 1 && data.length >= 45 ? base58.encode(data.subarray(13, 45)) : null;
  return { slot, upgradeAuthority };
}

function typeName(type: unknown): string {
  if (typeof type === "string") return type;
  if (type && typeof type === "object") {
    const [kind, inner] = Object.entries(type as Record<string, unknown>)[0] ?? [];
    if (kind === "defined") return typeof inner === "string" ? inner : String((inner as any)?.name ?? "defined");
    if (kind === "array" && Array.isArray(inner)) return `[${typeName(inner[0])}; ${inner[1]}]`;
    if (kind) return `${kind}<${typeName(inner)}>`;
  }
  return "unknown";
}

function flattenAccounts(accounts: any[], prefix = ""): string[] {
  return (accounts ?? []).flatMap((a: any) => {
    if (Array.isArray(a?.accounts)) return flattenAccounts(a.accounts, `${prefix}${a.name}.`);
    const flags = [
      (a?.signer ?? a?.isSigner) ? "signer" : "",
      (a?.writable ?? a?.isMut) ? "mut" : "",
      a?.pda ? "pda" : "",
      (a?.optional ?? a?.isOptional) ? "opt" : "",
    ].filter(Boolean);
    return [`${prefix}${a?.name}${flags.length ? `[${flags.join(",")}]` : ""}`];
  });
}

/**
 * Compact, audit-oriented text view of an Anchor IDL (legacy and 0.30+ formats):
 * one line per instruction with its args and accounts flagged signer/mut/pda.
 */
export function summarizeIdl(idl: any): string {
  const name = idl?.metadata?.name ?? idl?.name ?? "unknown";
  const version = idl?.metadata?.version ?? idl?.version ?? "?";
  const instructions: string[] = (idl?.instructions ?? []).map((ix: any) =>
    `${ix.name}(${(ix.args ?? []).map((arg: any) => `${arg.name}: ${typeName(arg.type)}`).join(", ")}) accounts: ${flattenAccounts(ix.accounts).join(", ")}`,
  );
  const accounts: string[] = (idl?.accounts ?? []).map((a: any) => a.name);
  const errors: string[] = (idl?.errors ?? []).map((e: any) => `${e.code} ${e.name}`);
  return [
    `program ${name} v${version}: ${instructions.length} instructions`,
    ...instructions,
    `state accounts: ${accounts.join(", ") || "none"}`,
    `errors: ${errors.join(", ") || "none"}`,
  ].join("\n");
}

async function accountData(url: string, address: string, slice?: { offset: number; length: number }): Promise<Uint8Array | null> {
  const value = (await solanaRpc(url, "getAccountInfo", [address, { encoding: "base64", ...(slice ? { dataSlice: slice } : {}) }]))?.value;
  const encoded = value?.data?.[0];
  return typeof encoded === "string" ? base64.decode(encoded) : null;
}

async function fetchAnchorIdl(url: string, programId: string): Promise<unknown> {
  try {
    const data = await accountData(url, anchorIdlAddress(programId));
    return data ? decodeAnchorIdl(data) : null;
  } catch {
    return null;
  }
}

export type SolanaVerifiedBuild = {
  isVerified: boolean;
  repoUrl: string | null;
  commit: string | null;
  onChainHash: string | null;
  executableHash: string | null;
  lastVerifiedAt: string | null;
};

async function fetchVerifiedBuild(programId: string, chain: string): Promise<SolanaVerifiedBuild | null> {
  if (chain !== "solana:mainnet") return null;
  try {
    const response = await fetch(`https://verify.osec.io/status/${programId}`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!response.ok) return null;
    const data = await response.json();
    return {
      isVerified: Boolean(data?.is_verified),
      repoUrl: data?.repo_url || null,
      commit: data?.commit || null,
      onChainHash: data?.on_chain_hash || null,
      executableHash: data?.executable_hash || null,
      lastVerifiedAt: data?.last_verified_at || null,
    };
  } catch {
    return null;
  }
}

const RUST_SOURCE_FILE_CAP = 10;
const RUST_SOURCE_BYTE_CAP = 90_000;

/** Parse owner/repo from a GitHub HTTPS or SSH clone URL. */
export function parseGithubRepo(repoUrl: string): { owner: string; repo: string } | null {
  const trimmed = repoUrl.trim().replace(/\.git$/i, "");
  const https = trimmed.match(/^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/#?]+)/i);
  if (https) return { owner: https[1], repo: https[2] };
  const ssh = trimmed.match(/^git@github\.com:([^/]+)\/([^/#?]+)/i);
  if (ssh) return { owner: ssh[1], repo: ssh[2] };
  return null;
}

function rustSourcePriority(path: string): number {
  const lower = path.toLowerCase();
  if (lower.includes("/programs/") && lower.endsWith("/lib.rs")) return 0;
  if (lower.includes("/programs/") && lower.endsWith(".rs")) return 1;
  if (lower.endsWith("/src/lib.rs") || lower.endsWith("/src/main.rs")) return 2;
  if (lower.includes("/src/") && lower.endsWith(".rs")) return 3;
  if (lower.endsWith(".rs")) return 4;
  return 99;
}

/**
 * Pull a capped set of Rust/Anchor sources from an OtterSec-verified GitHub repo+commit
 * so scanners can review real program code, not only IDL metadata.
 */
export async function fetchVerifiedRustSource(
  repoUrl: string,
  commit: string | null,
): Promise<{ files: Array<{ path: string; content: string }>; note?: string } | null> {
  const parsed = parseGithubRepo(repoUrl);
  if (!parsed) return null;
  const ref = (commit && /^[0-9a-f]{7,40}$/i.test(commit) ? commit : null) || "HEAD";
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "ChainRivals-solana-source",
  };
  const token = process.env.GITHUB_TOKEN?.trim() || process.env.GH_TOKEN?.trim();
  if (token) headers.Authorization = `Bearer ${token}`;

  try {
    const treeRes = await fetch(
      `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
      { headers, cache: "no-store", signal: AbortSignal.timeout(10_000) },
    );
    if (!treeRes.ok) return null;
    const tree = await treeRes.json();
    const blobs: Array<{ path: string }> = Array.isArray(tree?.tree)
      ? tree.tree.filter((n: any) => n?.type === "blob" && typeof n.path === "string" && n.path.endsWith(".rs"))
      : [];
    if (blobs.length === 0) return { files: [], note: "Verified repo has no .rs files in the published tree." };

    const selected = [...blobs]
      .sort((a, b) => rustSourcePriority(a.path) - rustSourcePriority(b.path) || a.path.localeCompare(b.path))
      .slice(0, RUST_SOURCE_FILE_CAP);

    const files: Array<{ path: string; content: string }> = [];
    let bytes = 0;
    for (const file of selected) {
      if (bytes >= RUST_SOURCE_BYTE_CAP) break;
      const raw = await fetch(
        `https://raw.githubusercontent.com/${parsed.owner}/${parsed.repo}/${encodeURIComponent(ref)}/${file.path}`,
        { headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: "no-store", signal: AbortSignal.timeout(8_000) },
      );
      if (!raw.ok) continue;
      let content = await raw.text();
      const room = RUST_SOURCE_BYTE_CAP - bytes;
      if (content.length > room) content = `${content.slice(0, room)}\n/* … truncated */`;
      bytes += content.length;
      files.push({ path: file.path, content });
    }

    const note = blobs.length > files.length
      ? `Loaded ${files.length} of ${blobs.length} Rust files (capped for audit context).`
      : undefined;
    return files.length ? { files, note } : null;
  } catch {
    return null;
  }
}

export type SolanaOutflow = {
  signature: string;
  fromAddress: string;
  toAddress: string;
  asset: string;
  amount: string;
  blockTime: string | null;
  kind: "sol_transfer" | "spl_transfer";
  mint?: string;
};

function collectParsedIxs(tx: any): any[] {
  const outer = tx?.transaction?.message?.instructions ?? [];
  const inner = (tx?.meta?.innerInstructions ?? []).flatMap((g: any) => g?.instructions ?? []);
  return [...outer, ...inner];
}

/**
 * Observed SOL / SPL outflows for an address via getSignaturesForAddress + getTransaction.
 * Deterministic Investigator hops — does not invent bridges or peer ownership.
 */
export async function listSolanaOutflows(address: string, chain: string, limit = 25): Promise<SolanaOutflow[]> {
  const url = solanaRpcUrl(chain);
  let signatures: Array<{ signature: string; blockTime?: number | null }> = [];
  try {
    signatures = (await solanaRpc(url, "getSignaturesForAddress", [address, { limit: Math.min(Math.max(limit, 1), 40) }])) ?? [];
  } catch {
    return [];
  }
  if (!Array.isArray(signatures) || signatures.length === 0) return [];

  const outflows: SolanaOutflow[] = [];
  for (const row of signatures.slice(0, limit)) {
    if (!row?.signature || outflows.length >= limit) break;
    let tx: any;
    try {
      tx = await solanaRpc(url, "getTransaction", [
        row.signature,
        { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 },
      ]);
    } catch {
      continue;
    }
    if (!tx || tx?.meta?.err) continue;
    const blockTime = row.blockTime
      ? new Date(row.blockTime * 1000).toISOString()
      : (tx.blockTime ? new Date(tx.blockTime * 1000).toISOString() : null);

    for (const ix of collectParsedIxs(tx)) {
      const parsed = ix?.parsed;
      if (!parsed || typeof parsed !== "object") continue;
      const type = parsed.type;
      const info = parsed.info ?? {};
      if (type === "transfer" && info.source === address && info.destination && info.lamports != null) {
        outflows.push({
          signature: row.signature,
          fromAddress: address,
          toAddress: String(info.destination),
          asset: "SOL",
          amount: String(info.lamports),
          blockTime,
          kind: "sol_transfer",
        });
      } else if (
        (type === "transfer" || type === "transferChecked") &&
        (info.authority === address || info.multisigAuthority === address) &&
        info.destination
      ) {
        outflows.push({
          signature: row.signature,
          fromAddress: address,
          toAddress: String(info.destination),
          asset: info.mint ? String(info.mint) : "SPL",
          amount: String(info.amount ?? info.tokenAmount?.amount ?? "0"),
          blockTime,
          kind: "spl_transfer",
          mint: info.mint ? String(info.mint) : undefined,
        });
      }
      if (outflows.length >= limit) break;
    }
  }
  return outflows;
}

export type SolanaAddressType = "contract" | "wallet" | "unknown";

/** "contract" for executable programs, "wallet" for other existing accounts, "unknown" when absent or unreachable. */
export async function classifySolanaAddress(address: string, chain: string): Promise<SolanaAddressType> {
  try {
    const value = (await solanaRpc(solanaRpcUrl(chain), "getAccountInfo", [address, { encoding: "base64", dataSlice: { offset: 0, length: 0 } }]))?.value;
    if (!value) return "unknown";
    return value.executable ? "contract" : "wallet";
  } catch {
    return "unknown";
  }
}

export async function fetchSolanaProgram(address: string, chain: string): Promise<Record<string, unknown>> {
  const url = solanaRpcUrl(chain);
  let account: any;
  try {
    account = (await solanaRpc(url, "getAccountInfo", [address, { encoding: "jsonParsed" }]))?.value;
  } catch (error) {
    return { ok: false, error: `Could not reach Solana RPC: ${(error as Error).message}` };
  }
  if (!account) return { ok: false, error: "No account exists at this address on the selected cluster." };
  if (!account.executable) return { ok: false, error: "Address is not an executable Solana program." };

  let upgrade: { programDataAccount: string; lastDeploySlot: number | null; upgradeAuthority: string | null; upgradeable: boolean } | null = null;
  if (account.owner === UPGRADEABLE_LOADER) {
    const programData: string | undefined = account.data?.parsed?.info?.programData;
    if (programData) {
      const header = await accountData(url, programData, { offset: 0, length: 45 }).catch(() => null);
      const decoded = header ? decodeProgramDataHeader(header) : null;
      upgrade = {
        programDataAccount: programData,
        lastDeploySlot: decoded?.slot ?? null,
        upgradeAuthority: decoded?.upgradeAuthority ?? null,
        upgradeable: Boolean(decoded?.upgradeAuthority),
      };
    }
  }

  const [idl, verifiedBuild] = await Promise.all([fetchAnchorIdl(url, address), fetchVerifiedBuild(address, chain)]);
  const idlName = (idl as any)?.metadata?.name ?? (idl as any)?.name;
  let idlText = idl ? summarizeIdl(idl) : null;
  if (idlText && idlText.length > IDL_TEXT_LIMIT) idlText = `${idlText.slice(0, IDL_TEXT_LIMIT)}\n… (IDL truncated)`;

  let rustBundle: Awaited<ReturnType<typeof fetchVerifiedRustSource>> = null;
  if (verifiedBuild?.isVerified && verifiedBuild.repoUrl) {
    rustBundle = await fetchVerifiedRustSource(verifiedBuild.repoUrl, verifiedBuild.commit);
  }

  const evidence = {
    programId: address,
    cluster: chain,
    executable: true,
    loader: account.owner,
    lamports: account.lamports,
    upgradeability: upgrade ?? (account.owner === UPGRADEABLE_LOADER ? null : { upgradeable: false, note: "Deployed with a non-upgradeable loader." }),
    verifiedBuild,
    verifiedRustFiles: rustBundle?.files.map((f) => f.path) ?? [],
    verifiedRustNote: rustBundle?.note ?? null,
    anchorIdl: idl ? "present (see below)" : "not published on-chain",
  };

  const notes: string[] = [];
  if (!idl) notes.push("No on-chain Anchor IDL was found, so instruction and account layouts are not available.");
  if (!verifiedBuild?.isVerified) notes.push("No verified build links this program to public source code.");
  else if (!rustBundle?.files.length) notes.push("Verified build metadata is present, but Rust sources could not be loaded from the linked repository.");

  const rustText = rustBundle?.files.length
    ? `\n\n// Verified Rust / Anchor source (OtterSec → GitHub${verifiedBuild?.commit ? `@${verifiedBuild.commit.slice(0, 7)}` : ""})\n` +
      rustBundle.files.map((f) => `// ----- ${f.path} -----\n${f.content}`).join("\n\n")
    : "";

  return {
    ok: true,
    name: idlName ? `${idlName} (Solana program)` : "Solana Program",
    compiler: rustBundle?.files.length ? "anchor-rust" : idl ? "anchor" : "solana-bpf",
    idl: idl ?? null,
    source: `${JSON.stringify(evidence, null, 2)}${idlText ? `\n\n// Anchor IDL (on-chain, summarized: instruction accounts with signer/mut flags and args)\n${idlText}` : ""}${rustText}`,
    unavailableReason: notes.length ? `Program account verified. ${notes.join(" ")}` : undefined,
  };
}
