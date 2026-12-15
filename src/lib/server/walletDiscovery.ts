/**
 * Server-side wallet → contract discovery for security triage.
 *
 * Confidence policy:
 * - deployed: creation txs / creator indexers — high
 * - factory_created: internal CREATE/CREATE2 in the wallet's call chain — medium/high
 * - owns: eth_call owner()/getOwner()/admin() returns the wallet — high only
 * - proxy_implementation: explorer Proxy/Implementation — high
 * - interacted: unique tx counterparties confirmed as contracts — medium
 * - Never label interacted as owned/deployed
 * - Recursion is depth-capped (default 1, max 2)
 */

import { getAdapterForChain, ALL_CHAINS, ADAPTERS } from "@/adapters/registry";
import type {
  AddressType,
  ChainDiscoveryCoverage,
  DiscoveryReport,
  RelatedProgram,
} from "@/adapters/types";
import { asDeployedPrograms } from "@/adapters/types";
import { fetchEcosystemProgram, fetchEvmExplorer, indexedDeployments } from "./programFetch";
import { nearQuery, nearRpcUrls } from "./nearRpc";
import { classifySolanaAddress } from "./solanaProgram";

const DEPLOYED_CAP = 50;
const FACTORY_CAP = 25;
const INTERACTED_CAP = 25;
const OWNED_PROBE_CAP = 30;
const METADATA_ENRICH_CAP = 15;
const TX_PAGE_LIMIT = 10_000;
const DEFAULT_MAX_DEPTH = 1;
const ABSOLUTE_MAX_DEPTH = 2;

/** Ownable / AccessControl-style read selectors (no args). */
const OWNER_SELECTORS: { sel: string; name: string }[] = [
  { sel: "0x8da5cb5b", name: "owner()" },
  { sel: "0x893d20e8", name: "getOwner()" },
  { sel: "0xf851a440", name: "admin()" },
];

const cache = new Map<string, { at: number; report: DiscoveryReport }>();
const CACHE_TTL_MS = 60_000;

export interface DiscoverInput {
  address: string;
  /** Restrict to these chain ids; default = mainnets of format-matching ecosystems. */
  chainIds?: string[];
  includeInteracted?: boolean;
  /** Probe Ownable-style owner() on discovered contracts (default true). */
  includeOwned?: boolean;
  /** Include factory CREATE/CREATE2 via internal txs (default true). */
  includeFactory?: boolean;
  /** Recursion depth for proxy/owned follow-ups (default 1, max 2). */
  maxDepth?: number;
  /** When true, skip cache. */
  refresh?: boolean;
}

function clampDepth(n: number | undefined): number {
  if (n == null || Number.isNaN(n)) return DEFAULT_MAX_DEPTH;
  return Math.max(0, Math.min(ABSOLUTE_MAX_DEPTH, Math.floor(n)));
}

function cacheKey(input: DiscoverInput): string {
  const chains = (input.chainIds ?? []).slice().sort().join(",");
  return [
    input.address.trim().toLowerCase(),
    chains,
    input.includeInteracted !== false,
    input.includeOwned !== false,
    input.includeFactory !== false,
    clampDepth(input.maxDepth),
  ].join("|");
}

async function evmRpc(rpcUrl: string | undefined, method: string, params: unknown[]): Promise<unknown> {
  if (!rpcUrl) return null;
  try {
    const response = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    const data = await response.json();
    return data?.result ?? null;
  } catch {
    return null;
  }
}

async function evmHasCode(rpcUrl: string | undefined, address: string): Promise<boolean | null> {
  const code = (await evmRpc(rpcUrl, "eth_getCode", [address, "latest"])) as string | null;
  if (code == null) return null;
  return Boolean(code && code !== "0x" && code !== "0x0");
}

function decodeAddressWord(hex: string): string | null {
  if (!hex || hex === "0x" || hex === "0x0") return null;
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length < 64) return null;
  const addr = `0x${clean.slice(-40)}`;
  if (/^0x0{40}$/i.test(addr)) return null;
  if (!/^0x[a-fA-F0-9]{40}$/.test(addr)) return null;
  return addr;
}

async function probeOwner(
  rpcUrl: string | undefined,
  contract: string,
  wallet: string,
): Promise<{ matched: boolean; method?: string }> {
  if (!rpcUrl) return { matched: false };
  const target = wallet.toLowerCase();
  for (const { sel, name } of OWNER_SELECTORS) {
    const result = (await evmRpc(rpcUrl, "eth_call", [{ to: contract, data: sel }, "latest"])) as string | null;
    if (!result) continue;
    const owner = decodeAddressWord(result);
    if (owner && owner.toLowerCase() === target) {
      return { matched: true, method: name };
    }
  }
  return { matched: false };
}

async function enrichEvmMetadata(
  items: RelatedProgram[],
  chainId: string,
  depth = 0,
): Promise<RelatedProgram[]> {
  const targets = items
    .filter((c) =>
      c.relation === "deployed" ||
      c.relation === "factory_created" ||
      c.relation === "interacted" ||
      c.relation === "owns" ||
      c.relation === "self",
    )
    .slice(0, METADATA_ENRICH_CAP);
  const byAddr = new Map(items.map((c) => [c.address.toLowerCase(), { ...c }]));
  const extras: RelatedProgram[] = [];

  await Promise.all(
    targets.map(async (item) => {
      const { status, data } = await fetchEvmExplorer({
        action: "getsourcecode",
        address: item.address,
        chainid: chainId,
      });
      if (status !== 200 || data?.status !== "1" || !data?.result?.[0]) return;
      const row = data.result[0];
      const current = byAddr.get(item.address.toLowerCase());
      if (!current) return;
      const verified = Boolean(row.SourceCode);
      const proxy = row.Proxy === "1";
      const impl = row.Implementation || null;
      byAddr.set(item.address.toLowerCase(), {
        ...current,
        name: row.ContractName || current.name,
        verified,
        proxy,
        impl,
        scanEligible: true,
      });
      if (proxy && impl) {
        const implKey = String(impl).toLowerCase();
        if (!byAddr.has(implKey) && !extras.some((e) => e.address.toLowerCase() === implKey)) {
          extras.push({
            address: impl,
            chainId,
            relation: "proxy_implementation",
            confidence: "high",
            evidence: `Implementation of proxy ${item.address} (explorer Proxy=1).`,
            depth: depth + 1,
            scanEligible: true,
          });
        }
      }
    }),
  );

  return [...byAddr.values(), ...extras];
}

async function discoverFactoryCreated(
  wallet: string,
  chainId: string,
  deployedKeys: Set<string>,
): Promise<{ contracts: RelatedProgram[]; limitations: string[] }> {
  const limitations: string[] = [];
  const { status, data } = await fetchEvmExplorer({
    action: "txlistinternal",
    address: wallet,
    chainid: chainId,
  });

  if (status !== 200 || data?.status === "0") {
    const message = typeof data?.result === "string" ? data.result : data?.message;
    if (message && !/no.*(transaction|record)/i.test(String(message))) {
      limitations.push(`${chainId}: internal tx lookup partial — ${message}`);
    }
    return { contracts: [], limitations };
  }

  const internals: any[] = Array.isArray(data?.result) ? data.result.slice(0, TX_PAGE_LIMIT) : [];
  const found = new Map<string, RelatedProgram>();
  const walletLc = wallet.toLowerCase();

  for (const tx of internals) {
    const type = String(tx.type || "").toLowerCase();
    const created = tx.contractAddress as string | undefined;
    if (!created) continue;
    if (type !== "create" && type !== "create2" && type !== "create2_2") continue;
    const key = created.toLowerCase();
    if (deployedKeys.has(key) || found.has(key)) continue;

    const from = String(tx.from || "").toLowerCase();
    // High: wallet itself executed CREATE/CREATE2 (unusual for EOA but definitive).
    // Medium: wallet appears in the internal call graph (factory path); creator is often the factory.
    const direct = from === walletLc;
    found.set(key, {
      address: created,
      chainId,
      relation: "factory_created",
      confidence: direct ? "high" : "medium",
      evidence: direct
        ? `Internal ${type.toUpperCase()} with wallet as creator (\`from\`).`
        : `Internal ${type.toUpperCase()} in wallet-related call graph (factory path; creator ${tx.from || "unknown"}). Not claimed as wallet-owned.`,
      deployedAt: tx.timeStamp ? new Date(Number(tx.timeStamp) * 1000).toISOString() : undefined,
      depth: 0,
      scanEligible: true,
    });
  }

  const contracts = [...found.values()].slice(0, FACTORY_CAP);
  if (found.size > FACTORY_CAP) {
    limitations.push(`Factory-created list capped at ${FACTORY_CAP}.`);
  }
  return { contracts, limitations };
}

async function probeOwnership(
  wallet: string,
  chainId: string,
  rpcUrl: string | undefined,
  candidates: RelatedProgram[],
): Promise<RelatedProgram[]> {
  const owned: RelatedProgram[] = [];
  const seen = new Set<string>();
  // Prefer probing interacted + factory + deployed that aren't already "owns"
  const queue = candidates
    .filter((c) => c.relation === "interacted" || c.relation === "factory_created" || c.relation === "deployed")
    .slice(0, OWNED_PROBE_CAP);

  for (const item of queue) {
    const key = item.address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const result = await probeOwner(rpcUrl, item.address, wallet);
    if (!result.matched) continue;
    owned.push({
      address: item.address,
      chainId,
      relation: "owns",
      confidence: "high",
      evidence: `On-chain ${result.method} returns this wallet. Not inferred from transaction history.`,
      name: item.name,
      verified: item.verified,
      proxy: item.proxy,
      impl: item.impl,
      depth: item.depth ?? 0,
      scanEligible: true,
    });
  }
  return owned;
}

/**
 * Follow proxy implementations and re-probe ownership on newly discovered nodes
 * up to maxDepth hops from the seed set.
 */
async function recurseRelations(
  wallet: string,
  chainId: string,
  rpcUrl: string | undefined,
  seed: RelatedProgram[],
  maxDepth: number,
  includeOwned: boolean,
): Promise<{ contracts: RelatedProgram[]; limitations: string[] }> {
  const limitations: string[] = [];
  if (maxDepth <= 0) return { contracts: [], limitations };

  let frontier = seed.filter(
    (c) =>
      (c.relation === "proxy_implementation" || c.relation === "owns" || c.proxy) &&
      (c.depth ?? 0) < maxDepth,
  );
  const discovered: RelatedProgram[] = [];
  const known = new Set(seed.map((c) => c.address.toLowerCase()));

  for (let hop = 1; hop <= maxDepth && frontier.length; hop++) {
    const nextFrontier: RelatedProgram[] = [];
    const toEnrich = frontier.slice(0, METADATA_ENRICH_CAP);

    let enriched: RelatedProgram[] = [];
    try {
      enriched = await enrichEvmMetadata(toEnrich, chainId, hop - 1);
    } catch {
      limitations.push(`Recursion hop ${hop}: metadata enrichment failed.`);
      break;
    }

    for (const item of enriched) {
      const key = item.address.toLowerCase();
      if (known.has(key)) {
        // Still capture proxy_implementation extras from enrich
        if (item.relation === "proxy_implementation") continue;
        continue;
      }
      if (item.relation === "proxy_implementation") {
        known.add(key);
        const node = { ...item, depth: hop };
        discovered.push(node);
        if (hop < maxDepth) nextFrontier.push(node);
      }
    }

    // New impls from enrich that weren't in seed
    for (const item of enriched) {
      if (item.relation !== "proxy_implementation") continue;
      const key = item.address.toLowerCase();
      if (discovered.some((d) => d.address.toLowerCase() === key)) continue;
      if (seed.some((s) => s.address.toLowerCase() === key)) continue;
      known.add(key);
      const node = { ...item, depth: hop };
      discovered.push(node);
      if (hop < maxDepth) nextFrontier.push(node);
    }

    if (includeOwned) {
      const owned = await probeOwnership(wallet, chainId, rpcUrl, [
        ...toEnrich,
        ...discovered.filter((d) => (d.depth ?? 0) === hop),
      ]);
      for (const o of owned) {
        const key = o.address.toLowerCase();
        // Upgrade relation in discovered/seed handling via dedupe later
        if (!discovered.some((d) => d.address.toLowerCase() === key && d.relation === "owns")) {
          discovered.push({ ...o, depth: hop });
        }
      }
    }

    frontier = nextFrontier;
  }

  if (discovered.length) {
    limitations.push(
      `Recursive discovery depth ${maxDepth}: followed proxy implementations` +
        (includeOwned ? " and ownership probes" : "") +
        ". Expansion is capped to prevent graph blow-up.",
    );
  }

  return { contracts: discovered, limitations };
}

async function discoverEvmChain(
  wallet: string,
  chainId: string,
  opts: {
    includeInteracted: boolean;
    includeOwned: boolean;
    includeFactory: boolean;
    maxDepth: number;
  },
): Promise<{ contracts: RelatedProgram[]; coverage: ChainDiscoveryCoverage; limitations: string[] }> {
  const chain = ALL_CHAINS.find((c) => c.id === chainId);
  const limitations: string[] = [];
  const { status, data, issue } = await fetchEvmExplorer({ action: "txlist", address: wallet, chainid: chainId });

  if (issue && (issue.code === "not_configured" || issue.code === "invalid_key" || issue.code === "chain_unsupported")) {
    const note = issue.hint ? `${issue.message} ${issue.hint}` : issue.message;
    return {
      contracts: [],
      coverage: {
        chainId,
        chainName: chain?.name ?? chainId,
        status: "unavailable",
        note,
        contractCount: 0,
      },
      limitations: [`${chain?.short ?? chainId}: ${note}`],
    };
  }

  if (status !== 200 || data?.status === "0") {
    const message = typeof data?.result === "string" ? data.result : data?.message || `Explorer status ${status}`;
    const empty = /no transactions/i.test(String(message));
    return {
      contracts: [],
      coverage: {
        chainId,
        chainName: chain?.name ?? chainId,
        status: empty ? "ok" : "partial",
        note: empty ? "No transactions on this chain." : String(message),
        contractCount: 0,
      },
      limitations: empty ? [] : [`${chain?.short ?? chainId}: ${message}`],
    };
  }

  const txs: any[] = Array.isArray(data?.result) ? data.result.slice(0, TX_PAGE_LIMIT) : [];
  const deployedMap = new Map<string, RelatedProgram>();
  const interactCounts = new Map<string, number>();

  for (const tx of txs) {
    const created = tx.contractAddress as string | undefined;
    if ((!tx.to || tx.to === "") && created) {
      const key = created.toLowerCase();
      if (!deployedMap.has(key)) {
        deployedMap.set(key, {
          address: created,
          chainId,
          relation: "deployed",
          confidence: "high",
          evidence: "Contract-creation transaction (empty `to`, contractAddress set).",
          deployedAt: tx.timeStamp
            ? new Date(Number(tx.timeStamp) * 1000).toISOString()
            : undefined,
          depth: 0,
          scanEligible: true,
        });
      }
    } else if (opts.includeInteracted && tx.to) {
      const to = String(tx.to);
      if (to.toLowerCase() === wallet.toLowerCase()) continue;
      interactCounts.set(to.toLowerCase(), (interactCounts.get(to.toLowerCase()) ?? 0) + 1);
    }
  }

  const deployed = [...deployedMap.values()].slice(0, DEPLOYED_CAP);
  if (deployedMap.size > DEPLOYED_CAP) {
    limitations.push(`${chain?.short ?? chainId}: deployed list capped at ${DEPLOYED_CAP}.`);
  }

  let factoryCreated: RelatedProgram[] = [];
  if (opts.includeFactory) {
    const factory = await discoverFactoryCreated(wallet, chainId, new Set(deployedMap.keys()));
    factoryCreated = factory.contracts;
    limitations.push(...factory.limitations);
  }

  let interacted: RelatedProgram[] = [];
  if (opts.includeInteracted) {
    const exclude = new Set([
      ...deployedMap.keys(),
      ...factoryCreated.map((c) => c.address.toLowerCase()),
    ]);
    const candidates = [...interactCounts.entries()]
      .filter(([addr]) => !exclude.has(addr))
      .sort((a, b) => b[1] - a[1])
      .slice(0, INTERACTED_CAP * 3);

    const confirmed: RelatedProgram[] = [];
    for (const [addr, count] of candidates) {
      if (confirmed.length >= INTERACTED_CAP) break;
      const code = await evmHasCode(chain?.rpcUrl, addr);
      if (code !== true) continue;
      const sample = txs.find((t: any) => String(t.to || "").toLowerCase() === addr);
      confirmed.push({
        address: sample?.to || addr,
        chainId,
        relation: "interacted",
        confidence: "medium",
        evidence: `Appeared as transaction counterparty ${count} time(s); eth_getCode confirmed contract.`,
        txCount: count,
        depth: 0,
        scanEligible: true,
      });
    }
    interacted = confirmed;
    if (interactCounts.size > INTERACTED_CAP) {
      limitations.push(
        `${chain?.short ?? chainId}: interacted list is frequency-ranked and capped at ${INTERACTED_CAP}; not an ownership claim.`,
      );
    }
  }

  let contracts = [...deployed, ...factoryCreated, ...interacted];
  try {
    contracts = await enrichEvmMetadata(contracts, chainId, 0);
  } catch {
    limitations.push(`${chain?.short ?? chainId}: metadata enrichment failed; addresses still listed.`);
  }

  let owned: RelatedProgram[] = [];
  if (opts.includeOwned) {
    owned = await probeOwnership(wallet, chainId, chain?.rpcUrl, contracts);
    if (owned.length) {
      contracts = [...contracts, ...owned];
    } else {
      limitations.push(
        `${chain?.short ?? chainId}: no Ownable/admin() matches for probed contracts (ownership never inferred from txs).`,
      );
    }
  }

  if (opts.maxDepth > 0) {
    const { contracts: recursive, limitations: recLimits } = await recurseRelations(
      wallet,
      chainId,
      chain?.rpcUrl,
      contracts,
      opts.maxDepth,
      opts.includeOwned,
    );
    contracts = [...contracts, ...recursive];
    limitations.push(...recLimits);
  }

  const counts = {
    deployed: contracts.filter((c) => c.relation === "deployed").length,
    factory: contracts.filter((c) => c.relation === "factory_created").length,
    owns: contracts.filter((c) => c.relation === "owns").length,
    interacted: contracts.filter((c) => c.relation === "interacted").length,
  };

  return {
    contracts,
    coverage: {
      chainId,
      chainName: chain?.name ?? chainId,
      status: "ok",
      note: `deployed ${counts.deployed}, factory ${counts.factory}, owns ${counts.owns}, interacted ${counts.interacted}`,
      contractCount: contracts.length,
    },
    limitations,
  };
}

async function discoverNonEvm(
  wallet: string,
  chainId: string,
): Promise<{ contracts: RelatedProgram[]; coverage: ChainDiscoveryCoverage; limitations: string[] }> {
  const chain = ALL_CHAINS.find((c) => c.id === chainId);
  const adapter = getAdapterForChain(chainId);
  if (!adapter || !chain) {
    return {
      contracts: [],
      coverage: { chainId, chainName: chainId, status: "unavailable", note: "Unknown chain.", contractCount: 0 },
      limitations: [],
    };
  }

  const eco = chain.ecosystem;
  try {
    if (eco === "solana") {
      const result = await indexedDeployments(
        process.env.SOLANA_PROGRAM_INDEXER_URL,
        process.env.SOLANA_PROGRAM_INDEXER_TOKEN,
        wallet,
        chainId,
        "programs",
      );
      if ("error" in result) {
        return {
          contracts: [],
          coverage: { chainId, chainName: chain.name, status: "unavailable", note: result.error, contractCount: 0 },
          limitations: [result.error],
        };
      }
      const programs = "programs" in result ? result.programs : [];
      return {
        contracts: asDeployedPrograms(programs, chainId, "Solana program indexer: programs linked to this wallet."),
        coverage: { chainId, chainName: chain.name, status: "ok", contractCount: programs.length },
        limitations: [],
      };
    }

    if (eco === "stellar") {
      const result = await indexedDeployments(
        process.env.STELLAR_CONTRACT_INDEXER_URL,
        process.env.STELLAR_CONTRACT_INDEXER_TOKEN,
        wallet,
        chainId,
        "contracts",
      );
      if ("error" in result) {
        return {
          contracts: [],
          coverage: { chainId, chainName: chain.name, status: "unavailable", note: result.error, contractCount: 0 },
          limitations: [result.error],
        };
      }
      const contracts = "contracts" in result ? result.contracts : [];
      return {
        contracts: asDeployedPrograms(contracts, chainId, "Stellar contract indexer: contracts linked to this wallet."),
        coverage: { chainId, chainName: chain.name, status: "ok", contractCount: contracts.length },
        limitations: [],
      };
    }

    if (eco === "near") {
      const result = await fetchEcosystemProgram({
        ecosystem: "near",
        op: "getSubAccountContracts",
        address: wallet,
        chain: chainId,
      });
      const list = Array.isArray(result.contracts) ? (result.contracts as string[]) : [];
      const limitations: string[] = [];
      if (!process.env.NEAR_CONTRACT_INDEXER_URL) {
        limitations.push("NEAR: without NEAR_CONTRACT_INDEXER_URL, only the account itself is returned when it has code.");
      }
      return {
        contracts: asDeployedPrograms(
          list,
          chainId,
          process.env.NEAR_CONTRACT_INDEXER_URL
            ? "NEAR contract indexer."
            : "NEAR account has deployed code (self).",
          process.env.NEAR_CONTRACT_INDEXER_URL ? "high" : "medium",
        ),
        coverage: {
          chainId,
          chainName: chain.name,
          status: process.env.NEAR_CONTRACT_INDEXER_URL ? "ok" : list.length ? "partial" : "ok",
          contractCount: list.length,
          note: limitations[0],
        },
        limitations,
      };
    }

    if (eco === "sui") {
      const result = await fetchEcosystemProgram({
        ecosystem: "sui",
        op: "getWalletPackages",
        address: wallet,
        chain: chainId,
      });
      if (result.ok === false) {
        return {
          contracts: [],
          coverage: {
            chainId,
            chainName: chain.name,
            status: "unavailable",
            note: String(result.error || "Sui discovery failed."),
            contractCount: 0,
          },
          limitations: [String(result.error || "Sui discovery failed.")],
        };
      }
      const packages = Array.isArray(result.packages) ? (result.packages as string[]) : [];
      return {
        contracts: asDeployedPrograms(packages, chainId, "Sui published packages from recent FromAddress transactions."),
        coverage: { chainId, chainName: chain.name, status: "ok", contractCount: packages.length },
        limitations: packages.length
          ? []
          : ["Sui: only recent publish txs are scanned (last 50); older packages may be missing."],
      };
    }

    if (eco === "cosmwasm") {
      const result = await fetchEcosystemProgram({
        ecosystem: "cosmwasm",
        op: "getCreatorContracts",
        address: wallet,
        chain: chainId,
      });
      const list = Array.isArray(result.contracts) ? (result.contracts as string[]) : [];
      const contracts = asDeployedPrograms(list, chainId, "CosmWasm LCD contracts/creator endpoint.");

      // Best-effort admin ownership for a small sample
      const owns: RelatedProgram[] = [];
      const lcd = chain.rpcUrl;
      if (lcd) {
        for (const addr of list.slice(0, 10)) {
          try {
            const res = await fetch(`${lcd}/cosmwasm/wasm/v1/contract/${addr}`, {
              cache: "no-store",
              signal: AbortSignal.timeout(6000),
            });
            if (!res.ok) continue;
            const info = await res.json();
            const admin = info?.contract_info?.admin;
            if (admin && String(admin).toLowerCase() === wallet.toLowerCase()) {
              owns.push({
                address: addr,
                chainId,
                relation: "owns",
                confidence: "high",
                evidence: "CosmWasm contract admin field matches this wallet.",
                depth: 0,
                scanEligible: true,
              });
            }
          } catch {
            // ignore per-contract failures
          }
        }
      }

      return {
        contracts: [...contracts, ...owns],
        coverage: { chainId, chainName: chain.name, status: "ok", contractCount: contracts.length + owns.length },
        limitations: owns.length
          ? []
          : ["CosmWasm: ownership checked via admin field on up to 10 creator contracts only."],
      };
    }

    if (eco === "aptos") {
      const result = await fetchEcosystemProgram({
        ecosystem: "aptos",
        address: wallet,
        chain: chainId,
      });
      if (result.ok) {
        return {
          contracts: [
            {
              address: wallet,
              chainId,
              relation: "self",
              confidence: "high",
              evidence: "Account publishes Move modules at this address.",
              name: typeof result.name === "string" ? result.name : undefined,
              scanEligible: true,
              depth: 0,
            },
          ],
          coverage: {
            chainId,
            chainName: chain.name,
            status: "partial",
            note: "Aptos has no separate deployment index; self package only.",
            contractCount: 1,
          },
          limitations: ["Aptos: wallet→deployment index is not available; only accounts that publish modules are returned."],
        };
      }
      return {
        contracts: [],
        coverage: { chainId, chainName: chain.name, status: "ok", note: "No Move modules at this address.", contractCount: 0 },
        limitations: [],
      };
    }
  } catch (error) {
    return {
      contracts: [],
      coverage: {
        chainId,
        chainName: chain.name,
        status: "unavailable",
        note: (error as Error).message,
        contractCount: 0,
      },
      limitations: [`${chain.short}: ${(error as Error).message}`],
    };
  }

  return {
    contracts: [],
    coverage: { chainId, chainName: chain.name, status: "unavailable", note: "Discovery not implemented.", contractCount: 0 },
    limitations: [],
  };
}

async function classifyOnChain(address: string, chainId: string): Promise<AddressType> {
  const chain = ALL_CHAINS.find((c) => c.id === chainId);
  if (!chain) return "unknown";
  if (chain.ecosystem === "evm") {
    const code = await evmHasCode(chain.rpcUrl, address);
    if (code === null) return "unknown";
    return code ? "contract" : "wallet";
  }
  if (chain.ecosystem === "solana") {
    return classifySolanaAddress(address, chainId);
  }
  if (chain.ecosystem === "near") {
    try {
      const state = await nearQuery(nearRpcUrls(chainId), { request_type: "view_account", account_id: address });
      const hasCode = Boolean(state?.code_hash) && state.code_hash !== "11111111111111111111111111111111";
      if (!state) return "unknown";
      return hasCode ? "contract" : "wallet";
    } catch {
      return "unknown";
    }
  }
  if (chain.ecosystem === "stellar") {
    const c = address.trim().toUpperCase();
    if (c.startsWith("C")) return "contract";
    if (c.startsWith("G")) return "wallet";
    return "unknown";
  }
  if (chain.ecosystem === "cosmwasm" && chain.rpcUrl) {
    try {
      const res = await fetch(`${chain.rpcUrl}/cosmwasm/wasm/v1/contract/${address}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      return res.ok ? "contract" : "wallet";
    } catch {
      return "unknown";
    }
  }
  if (chain.ecosystem === "aptos") {
    const rest =
      chainId === "aptos:testnet"
        ? "https://fullnode.testnet.aptoslabs.com/v1"
        : "https://fullnode.mainnet.aptoslabs.com/v1";
    try {
      const res = await fetch(`${rest}/accounts/${address}/modules`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
      const mods = res.ok ? await res.json() : [];
      return Array.isArray(mods) && mods.length > 0 ? "contract" : "wallet";
    } catch {
      return "unknown";
    }
  }
  if (chain.ecosystem === "sui") {
    const result = await fetchEcosystemProgram({
      ecosystem: "sui",
      address,
      chain: chainId,
    });
    if (result.ok) return "contract";
    if (String(result.error || "").includes("not configured")) return "unknown";
    return "wallet";
  }
  return "unknown";
}

function pickChains(address: string, chainIds?: string[]): string[] {
  if (chainIds?.length) return [...new Set(chainIds)];
  const matching = ADAPTERS.filter((a) => a.validateAddress(address).ok);
  return matching.flatMap((a) => a.chains.filter((c) => !c.isTestnet).map((c) => c.id));
}

function dominantType(types: AddressType[]): AddressType {
  if (types.includes("contract")) return "contract";
  if (types.includes("wallet")) return "wallet";
  return "unknown";
}

const RELATION_RANK: Record<RelatedProgram["relation"], number> = {
  owns: 0,
  deployed: 1,
  factory_created: 2,
  proxy_implementation: 3,
  self: 4,
  interacted: 5,
};

function dedupeContracts(contracts: RelatedProgram[]): RelatedProgram[] {
  const map = new Map<string, RelatedProgram>();
  for (const c of contracts) {
    const key = `${c.chainId}:${c.address.toLowerCase()}`;
    const prev = map.get(key);
    if (!prev || RELATION_RANK[c.relation] < RELATION_RANK[prev.relation]) map.set(key, c);
  }
  return [...map.values()].sort((a, b) => {
    if (RELATION_RANK[a.relation] !== RELATION_RANK[b.relation]) {
      return RELATION_RANK[a.relation] - RELATION_RANK[b.relation];
    }
    return (b.txCount ?? 0) - (a.txCount ?? 0);
  });
}

/**
 * Multi-chain wallet/contract discovery. Prefer calling via POST /api/discover.
 */
export async function discoverAddress(input: DiscoverInput): Promise<DiscoveryReport> {
  const address = input.address.trim();
  const includeInteracted = input.includeInteracted !== false;
  const includeOwned = input.includeOwned !== false;
  const includeFactory = input.includeFactory !== false;
  const maxDepth = clampDepth(input.maxDepth);
  const key = cacheKey({ ...input, address });
  if (!input.refresh) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.report;
  }

  const matching = ADAPTERS.filter((a) => a.validateAddress(address).ok);
  if (matching.length === 0) {
    return {
      wallet: address,
      addressType: "unknown",
      contracts: [],
      coverage: [],
      limitations: ["Address does not match any supported ecosystem format."],
    };
  }

  const normalized = matching[0].validateAddress(address).normalized;
  const chainIds = pickChains(normalized, input.chainIds);
  const coverage: ChainDiscoveryCoverage[] = [];
  const limitations: string[] = [];
  const contracts: RelatedProgram[] = [];
  const types: AddressType[] = [];

  const queue = [...chainIds];
  const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (queue.length) {
      const chainId = queue.shift()!;
      const chain = ALL_CHAINS.find((c) => c.id === chainId);
      if (!chain) continue;
      const type = await classifyOnChain(normalized, chainId);
      types.push(type);

      if (type === "contract") {
        contracts.push({
          address: normalized,
          chainId,
          relation: "self",
          confidence: "high",
          evidence: "Address has on-chain code / modules on this network.",
          depth: 0,
          scanEligible: true,
        });
        if (chain.ecosystem === "evm") {
          try {
            const enriched = await enrichEvmMetadata(
              [
                {
                  address: normalized,
                  chainId,
                  relation: "self",
                  confidence: "high",
                  evidence: "Submitted address is a contract.",
                  depth: 0,
                  scanEligible: true,
                },
              ],
              chainId,
              0,
            );
            contracts.push(...enriched.filter((e) => e.relation === "proxy_implementation"));
            const self = enriched.find((e) => e.address.toLowerCase() === normalized.toLowerCase());
            if (self) {
              const idx = contracts.findIndex(
                (c) => c.chainId === chainId && c.address.toLowerCase() === normalized.toLowerCase() && c.relation === "self",
              );
              if (idx >= 0) contracts[idx] = { ...contracts[idx], ...self, relation: "self" };
            }
            if (includeOwned) {
              const owned = await probeOwnership(normalized, chainId, chain.rpcUrl, enriched);
              // For a submitted contract, ownership of *other* contracts isn't probed here;
              // instead check if this contract's owner is interesting — skip.
              void owned;
            }
            if (maxDepth > 0) {
              const { contracts: recursive, limitations: recLimits } = await recurseRelations(
                normalized,
                chainId,
                chain.rpcUrl,
                contracts.filter((c) => c.chainId === chainId),
                maxDepth,
                false,
              );
              contracts.push(...recursive);
              limitations.push(...recLimits);
            }
          } catch {
            // ignore enrichment failures
          }
        }
        coverage.push({
          chainId,
          chainName: chain.name,
          status: "ok",
          note: "Address is a contract on this chain.",
          contractCount: 1,
        });
        continue;
      }

      if (chain.ecosystem === "evm") {
        const result = await discoverEvmChain(normalized, chainId, {
          includeInteracted,
          includeOwned,
          includeFactory,
          maxDepth,
        });
        contracts.push(...result.contracts);
        coverage.push(result.coverage);
        limitations.push(...result.limitations);
      } else {
        const result = await discoverNonEvm(normalized, chainId);
        contracts.push(...result.contracts);
        coverage.push(result.coverage);
        limitations.push(...result.limitations);
      }
    }
  });
  await Promise.all(workers);

  const report: DiscoveryReport = {
    wallet: normalized,
    addressType: dominantType(types),
    contracts: dedupeContracts(contracts),
    coverage,
    limitations: [...new Set(limitations.filter(Boolean))],
  };

  cache.set(key, { at: Date.now(), report });
  return report;
}

/** Single-chain discovery used by adapters / tools. */
export async function discoverOnChain(
  wallet: string,
  chainId: string,
  includeInteracted = true,
  opts?: { includeOwned?: boolean; includeFactory?: boolean; maxDepth?: number },
): Promise<RelatedProgram[]> {
  const chain = ALL_CHAINS.find((c) => c.id === chainId);
  if (!chain) return [];
  if (chain.ecosystem === "evm") {
    const { contracts } = await discoverEvmChain(wallet, chainId, {
      includeInteracted,
      includeOwned: opts?.includeOwned !== false,
      includeFactory: opts?.includeFactory !== false,
      maxDepth: clampDepth(opts?.maxDepth),
    });
    return contracts;
  }
  const { contracts } = await discoverNonEvm(wallet, chainId);
  return contracts;
}
