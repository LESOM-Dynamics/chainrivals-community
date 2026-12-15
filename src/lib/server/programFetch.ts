import { getAdapter } from "@/adapters/registry";
import { classifySolanaAddress, fetchSolanaProgram } from "./solanaProgram";
import { nearQuery, nearRpcUrls } from "./nearRpc";

export const ALLOWED_EVM_ACTIONS = new Set(["getsourcecode", "txlist", "txlistinternal", "tokentx"]);

const APTOS_RESTS: Record<string, string> = {
  "aptos:mainnet": "https://fullnode.mainnet.aptoslabs.com/v1",
  "aptos:testnet": "https://fullnode.testnet.aptoslabs.com/v1",
};
function suiRpc(chain: string): string | undefined {
  return chain === "sui:testnet" ? process.env.SUI_TESTNET_RPC_URL : process.env.SUI_MAINNET_RPC_URL;
}

async function rpc(url: string, method: string, params: unknown[]) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    cache: "no-store",
  });
  return response.json();
}

export async function indexedDeployments(url: string | undefined, token: string | undefined, address: string, chain: string, field: "programs" | "contracts") {
  if (!url) return { ok: false as const, error: "Deployment discovery is not configured for this ecosystem. Add the corresponding server-side indexer URL." };
  const endpoint = url.replaceAll("{address}", encodeURIComponent(address)).replaceAll("{chain}", encodeURIComponent(chain));
  const response = await fetch(endpoint, { headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: "no-store" });
  if (!response.ok) return { ok: false as const, error: `Deployment indexer returned ${response.status}.` };
  const data = await response.json();
  const values = Array.isArray(data) ? data : data?.[field] || data?.data || [];
  const deployments = values
    .map((item: any) => (typeof item === "string" ? item : item.address || item.programId || item.contractId))
    .filter((item: unknown): item is string => typeof item === "string");
  return { ok: true as const, [field]: [...new Set(deployments)].slice(0, 100) } as
    | { ok: true; programs: string[] }
    | { ok: true; contracts: string[] };
}

export interface EcosystemProgramInput {
  ecosystem: "solana" | "aptos" | "sui" | "stellar" | "cosmwasm" | "near";
  op?: "getWalletPrograms" | "getWalletPackages" | "getWalletContracts" | "getContract" | "getProgram" | "getCreatorContracts" | "getSubAccountContracts" | "classify";
  address: string;
  chain: string;
}

function chainEndpoint(ecosystem: "cosmwasm", chain: string): string | undefined {
  const chains = getAdapter(ecosystem).chains;
  return (chains.find((c) => c.id === chain) ?? chains[0])?.rpcUrl;
}

async function getJson(url: string): Promise<any | null> {
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) });
  return response.ok ? response.json() : null;
}

async function nearSourceMetadata(url: string[], account: string): Promise<unknown> {
  try {
    const result = await nearQuery(url, { request_type: "call_function", account_id: account, method_name: "contract_source_metadata", args_base64: "e30=" });
    if (!Array.isArray(result?.result)) return null;
    return JSON.parse(Buffer.from(result.result).toString("utf8"));
  } catch {
    return null;
  }
}

export async function fetchEcosystemProgram(input: EcosystemProgramInput): Promise<Record<string, unknown>> {
  const validation = getAdapter(input.ecosystem)?.validateAddress(String(input.address ?? ""));
  if (!validation?.ok) return { ok: false, error: validation?.hint || "Invalid address for this ecosystem." };
  input = { ...input, address: encodeURIComponent(validation.normalized) };

  switch (input.ecosystem) {
    case "cosmwasm": {
      const lcd = chainEndpoint("cosmwasm", input.chain);
      if (!lcd) return { ok: false, error: "No LCD endpoint is configured for this chain." };
      if (input.op === "getCreatorContracts") {
        const data = await getJson(`${lcd}/cosmwasm/wasm/v1/contracts/creator/${input.address}`);
        return { ok: true, contracts: (data?.contract_addresses ?? []).slice(0, 100) };
      }
      let info: any;
      try {
        info = await getJson(`${lcd}/cosmwasm/wasm/v1/contract/${input.address}`);
      } catch {
        return { ok: false, error: `Could not reach the CosmWasm REST endpoint for this chain (${new URL(lcd).host}).` };
      }
      const contract = info?.contract_info;
      if (!contract) return { ok: false, error: "No CosmWasm contract found at this address." };
      const history = await getJson(`${lcd}/cosmwasm/wasm/v1/contract/${input.address}/history`).catch(() => null);
      const entries = (history?.entries ?? []).map((e: any) => ({ operation: e.operation, codeId: e.code_id, updated: e.updated }));
      return {
        ok: true,
        name: contract.label || "CosmWasm Contract",
        compiler: "cosmwasm-std",
        source: JSON.stringify({
          contract: decodeURIComponent(input.address),
          codeId: contract.code_id,
          creator: contract.creator,
          admin: contract.admin || null,
          migratable: Boolean(contract.admin),
          label: contract.label,
          ibcPortId: contract.ibc_port_id || null,
          codeHistory: entries,
        }, null, 2),
      };
    }
    case "near": {
      const rpcUrl = nearRpcUrls(input.chain);
      const account = decodeURIComponent(input.address);
      const hasCode = (s: any) => Boolean(s?.code_hash) && s.code_hash !== "11111111111111111111111111111111";
      if (input.op === "classify") {
        try {
          const s = await nearQuery(rpcUrl, { request_type: "view_account", account_id: account });
          return { ok: true, type: !s ? "unknown" : hasCode(s) ? "contract" : "wallet" };
        } catch {
          return { ok: true, type: "unknown" };
        }
      }
      if (input.op === "getSubAccountContracts") {
        if (process.env.NEAR_CONTRACT_INDEXER_URL) {
          return indexedDeployments(process.env.NEAR_CONTRACT_INDEXER_URL, process.env.NEAR_CONTRACT_INDEXER_TOKEN, account, input.chain, "contracts");
        }
        const self = await nearQuery(rpcUrl, { request_type: "view_account", account_id: account });
        return { ok: true, contracts: hasCode(self) ? [account] : [] };
      }
      let state: any;
      try {
        state = await nearQuery(rpcUrl, { request_type: "view_account", account_id: account });
      } catch (error) {
        return { ok: false, error: `Could not reach NEAR RPC: ${(error as Error).message}` };
      }
      if (!state) return { ok: false, error: "This NEAR account does not exist on the selected network." };
      if (!hasCode(state)) {
        return { ok: false, error: "This NEAR account has no deployed contract code." };
      }
      const code = await nearQuery(rpcUrl, { request_type: "view_code", account_id: account }).catch(() => null);
      const keys = await nearQuery(rpcUrl, { request_type: "view_access_key_list", account_id: account }).catch(() => null);
      const fullAccessKeys = (keys?.keys ?? []).filter((k: any) => k?.access_key?.permission === "FullAccess").length;
      const metadata = await nearSourceMetadata(rpcUrl, account);
      return {
        ok: true,
        name: `NEAR contract @ ${account}`,
        compiler: "near-sdk",
        source: JSON.stringify({
          account,
          codeHash: state.code_hash,
          codeSizeBytes: code?.code_base64 ? Math.floor((code.code_base64.length * 3) / 4) : null,
          storageUsageBytes: state.storage_usage,
          balanceYocto: state.amount,
          lockedYocto: state.locked,
          accessKeys: keys ? { total: (keys.keys ?? []).length, fullAccess: fullAccessKeys, locked: fullAccessKeys === 0 } : null,
          sourceMetadata: metadata,
        }, null, 2),
      };
    }
    case "solana": {
      if (input.op === "getWalletPrograms") {
        return indexedDeployments(process.env.SOLANA_PROGRAM_INDEXER_URL, process.env.SOLANA_PROGRAM_INDEXER_TOKEN, input.address, input.chain, "programs");
      }
      if (input.op === "classify") return { ok: true, type: await classifySolanaAddress(input.address, input.chain) };
      return fetchSolanaProgram(input.address, input.chain);
    }
    case "aptos": {
      const response = await fetch(`${APTOS_RESTS[input.chain] ?? APTOS_RESTS["aptos:mainnet"]}/accounts/${input.address}/modules`, { cache: "no-store" });
      const modules = response.ok ? await response.json() : [];
      if (!Array.isArray(modules) || modules.length === 0) return { ok: false, error: "No Move modules found at this address." };
      const abi = modules.map((module: any) => module.abi).filter(Boolean);
      return { ok: true, name: `Aptos package (${modules.length} module(s))`, compiler: "move", abi, source: JSON.stringify(abi, null, 2), unavailableReason: "Auditing published Move ABI; original Move source is not on-chain." };
    }
    case "sui": {
      const endpoint = suiRpc(input.chain);
      if (!endpoint) return { ok: false, error: "Sui RPC is not configured. Add the selected network's server-side SUI_*_RPC_URL." };
      if (input.op === "getWalletPackages") {
        const transactions = await rpc(endpoint, "suix_queryTransactionBlocks", [{ FromAddress: input.address }, null, 50, { showObjectChanges: true }]);
        const packageIds = (transactions?.result?.data || []).flatMap((tx: any) =>
          (tx.objectChanges || []).filter((change: any) => change.type === "published" && change.packageId).map((change: any) => change.packageId),
        );
        return { ok: true, packages: [...new Set(packageIds)].slice(0, 10) };
      }
      const modules = await rpc(endpoint, "sui_getNormalizedMoveModulesByPackage", [input.address]);
      const normalized = modules?.result ?? {};
      if (Object.keys(normalized).length === 0) return { ok: false, error: "No Sui Move package found at this address." };
      return { ok: true, name: `Sui package (${Object.keys(normalized).length} module(s))`, compiler: "move", abi: normalized, source: JSON.stringify(normalized, null, 2), unavailableReason: "Auditing normalized on-chain Move module interfaces; original source is not on-chain." };
    }
    case "stellar": {
      if (input.op === "getWalletContracts") {
        return indexedDeployments(process.env.STELLAR_CONTRACT_INDEXER_URL, process.env.STELLAR_CONTRACT_INDEXER_TOKEN, input.address, input.chain, "contracts");
      }
      return {
        ok: true,
        name: "Soroban Contract",
        compiler: "soroban-sdk",
        source: JSON.stringify({ contractId: input.address, network: input.chain }, null, 2),
        unavailableReason: "Soroban contracts compile to WASM; original Rust source is not universally published on-chain. Report findings are limited to metadata and the Soroban rule pack.",
      };
    }
  }
}

export interface EvmExplorerRequest {
  action: "getsourcecode" | "txlist" | "txlistinternal" | "tokentx";
  address: string;
  chainid?: string | number;
  /** Page size for account actions (Etherscan max 10000). */
  offset?: number;
  /** First block to return for account actions (default 0). */
  startblock?: number;
  /** Order for account actions (default newest first). */
  sort?: "asc" | "desc";
}

/** Why the explorer could not answer. Shown to users instead of an empty result. */
export interface ExplorerIssue {
  code: "not_configured" | "invalid_key" | "rate_limited" | "chain_unsupported" | "timeout" | "upstream";
  message: string;
  hint?: string;
}

const NOT_CONFIGURED = "Explorer is not configured. Add ETHERSCAN_API_KEY to .env.local.";

/**
 * Etherscan answers most failures with HTTP 200, status "0" and the reason in `result`
 * (invalid key, rate limit, chain not on your plan). "No transactions found" is not a failure.
 */
export function explorerIssue(status: number, data: any): ExplorerIssue | null {
  const text = String(
    (typeof data?.error === "string" && data.error) ||
      (typeof data?.result === "string" && data.result) ||
      (data?.status === "0" && data?.message) ||
      "",
  );
  if (status === 503 && /not configured/i.test(text)) {
    return { code: "not_configured", message: text || NOT_CONFIGURED, hint: "Set ETHERSCAN_API_KEY (one Etherscan key covers every supported EVM chain)." };
  }
  if (status === 504 || /timed out|timeout|aborted/i.test(text)) {
    return { code: "timeout", message: text || "The block explorer did not answer in time.", hint: "Retry in a minute." };
  }
  if (status === 200 && (data?.status !== "0" || /no (transactions|records|internal transactions|token transfers) found/i.test(text) || Array.isArray(data?.result))) {
    return null;
  }
  if (/invalid api.?key|missing\/invalid api key|api key.*(invalid|missing)/i.test(text)) {
    return { code: "invalid_key", message: text, hint: "Check ETHERSCAN_API_KEY. It must be an etherscan.io key; Polygonscan, Arbiscan and other per-chain keys do not work with the v2 API." };
  }
  if (/rate limit|max calls|limit reached|too many requests/i.test(text) || status === 429) {
    return { code: "rate_limited", message: text || "Explorer rate limit reached.", hint: "Lower INVESTIGATOR_EXPLORER_RPS or upgrade the Etherscan plan." };
  }
  if (/not supported|unsupported chainid|upgrade|chainid parameter|api pro/i.test(text)) {
    return { code: "chain_unsupported", message: text, hint: "This chain is not available on your Etherscan plan." };
  }
  return { code: "upstream", message: text || `Explorer returned HTTP ${status}.` };
}

// Arc chains go through Blockscout's Etherscan-compatible API: Etherscan V2 lacks Arc Testnet and
// serves Arc mainnet only on paid plans. With BLOCKSCOUT_API_KEY (free tier) both use the PRO API;
// without it, Arc Testnet falls back to its public instance (tightly rate-limited) and Arc mainnet
// to Etherscan V2, because its public instance blocks server requests.
const BLOCKSCOUT_CHAINS: Record<string, string | null> = {
  "5042": null,
  "5042002": "https://explorer.testnet.arc.io/api",
};
function blockscoutApi(chainid: string): { base: string; params: Record<string, string> } | undefined {
  if (!(chainid in BLOCKSCOUT_CHAINS)) return undefined;
  const key = process.env.BLOCKSCOUT_API_KEY?.trim();
  if (key) return { base: "https://api.blockscout.com/v2/api", params: { chain_id: chainid, apikey: key } };
  const keyless = BLOCKSCOUT_CHAINS[chainid];
  return keyless ? { base: keyless, params: {} } : undefined;
}

// Blockscout names proxy fields differently and returns extra files separately; reshape to Etherscan's form.
function normalizeBlockscoutSource(data: any) {
  if (!Array.isArray(data?.result)) return data;
  return {
    ...data,
    result: data.result.map((x: any) => ({
      ...x,
      SourceCode: x.AdditionalSources?.length
        ? [{ Filename: x.FileName, SourceCode: x.SourceCode }, ...x.AdditionalSources]
            .map((s: any) => `// File: ${s.Filename}\n${s.SourceCode}`)
            .join("\n\n")
        : x.SourceCode,
      Proxy: x.IsProxy === true || x.IsProxy === "true" ? "1" : "0",
      Implementation: x.ImplementationAddress || "",
    })),
  };
}

export async function fetchEvmExplorer({ action, address, chainid, offset, startblock, sort }: EvmExplorerRequest): Promise<{ status: number; data: any; issue: ExplorerIssue | null }> {
  const chain = String(chainid || "1");
  const blockscout = blockscoutApi(chain);
  const apiKey = process.env.ETHERSCAN_API_KEY?.trim();
  if (!blockscout && !apiKey) {
    const data = { error: NOT_CONFIGURED };
    return { status: 503, data, issue: explorerIssue(503, data) };
  }
  const accountAction = action === "txlist" || action === "txlistinternal" || action === "tokentx";
  const params = new URLSearchParams({
    module: accountAction ? "account" : "contract",
    action,
    address,
  });
  for (const [key, value] of Object.entries(blockscout?.params ?? { chainid: chain, apikey: apiKey! })) params.set(key, value);
  if (accountAction) {
    params.set("startblock", String(Math.max(0, Math.floor(startblock ?? 0))));
    // "latest", not a fixed number: chains like Arbitrum are already past block 99,999,999.
    // Blockscout treats a missing endblock as latest.
    if (!blockscout) params.set("endblock", "latest");
    params.set("sort", sort ?? "desc");
    if (offset) {
      params.set("page", "1");
      params.set("offset", String(Math.min(10_000, Math.max(1, Math.floor(offset)))));
    }
  }
  let upstream: Response;
  try {
    upstream = await fetch(`${blockscout?.base ?? "https://api.etherscan.io/v2/api"}?${params.toString()}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(Number(process.env.EXPLORER_TIMEOUT_MS || 20_000)),
    });
  } catch (error) {
    const timedOut = (error as Error)?.name === "TimeoutError" || (error as Error)?.name === "AbortError";
    const data = { error: timedOut ? "The block explorer did not answer in time." : `Block explorer unreachable: ${(error as Error)?.message || "network error"}` };
    const status = timedOut ? 504 : 502;
    return { status, data, issue: explorerIssue(status, data) };
  }
  let data: any;
  try {
    data = await upstream.json();
  } catch {
    data = { error: `Block explorer returned a non-JSON response (HTTP ${upstream.status}).` };
  }
  const status = upstream.ok ? 200 : upstream.status;
  return {
    status,
    data: blockscout && action === "getsourcecode" ? normalizeBlockscoutSource(data) : data,
    issue: explorerIssue(status, data),
  };
}

export interface EvmLog {
  address: string;
  topics: string[];
  data: string;
  logIndex?: string;
}

/**
 * A transaction's receipt logs through the explorer's JSON-RPC proxy (Etherscan v2), used to read
 * bridge deposit records. Server-only: not exposed through /api/explorer.
 */
export async function fetchEvmTxReceipt(chainid: string | number, txHash: string): Promise<{ logs: EvmLog[] | null; blockNumber?: number; issue: ExplorerIssue | null }> {
  const chain = String(chainid || "1");
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) return { logs: null, issue: { code: "upstream", message: "Not a transaction hash." } };
  const apiKey = process.env.ETHERSCAN_API_KEY?.trim();
  if (!apiKey) {
    const data = { error: NOT_CONFIGURED };
    return { logs: null, issue: explorerIssue(503, data) };
  }
  const params = new URLSearchParams({ chainid: chain, module: "proxy", action: "eth_getTransactionReceipt", txhash: txHash, apikey: apiKey });
  try {
    const res = await fetch(`https://api.etherscan.io/v2/api?${params.toString()}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(Number(process.env.EXPLORER_TIMEOUT_MS || 20_000)),
    });
    const text = await res.text();
    let data: any;
    try {
      data = JSON.parse(text);
    } catch {
      return { logs: null, issue: { code: "upstream", message: `Block explorer returned a non-JSON response (HTTP ${res.status}).` } };
    }
    const receipt = data?.result;
    if (receipt && typeof receipt === "object" && Array.isArray(receipt.logs)) {
      return { logs: receipt.logs as EvmLog[], blockNumber: receipt.blockNumber ? Number(receipt.blockNumber) : undefined, issue: null };
    }
    const message = data?.error?.message || (typeof receipt === "string" ? receipt : data?.message) || "Receipt not available.";
    return { logs: null, issue: explorerIssue(res.ok ? 200 : res.status, { status: "0", result: message }) ?? { code: "upstream", message } };
  } catch (error) {
    const timedOut = (error as Error)?.name === "TimeoutError" || (error as Error)?.name === "AbortError";
    return { logs: null, issue: { code: timedOut ? "timeout" : "upstream", message: timedOut ? "The block explorer did not answer in time." : `Block explorer unreachable: ${(error as Error)?.message}` } };
  }
}
