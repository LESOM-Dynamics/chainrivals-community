import { z } from "zod";
import type { ToolDefinition } from "./types";
import { ADAPTERS_BY_ECOSYSTEM, CHAINS_BY_ID, getAdapter, getAdapterForChain } from "@/adapters/registry";
import type { EcosystemId } from "@/adapters/types";
import { fetchEcosystemProgram, fetchEvmExplorer } from "@/lib/server/programFetch";
import { collectThreatIntelViaConnectors } from "@/lib/server/connectors/capabilities/threatIntel";

const EcosystemEnum = z.enum(["evm", "solana", "stellar", "aptos", "sui", "cosmwasm", "near"]);

function jsonSchemaFrom(properties: Record<string, unknown>, required: string[]): Record<string, unknown> {
  return { type: "object", properties, required, additionalProperties: false };
}

// --- fetchProgramSource -------------------------------------------------

const fetchProgramSourceInput = z.object({
  address: z.string().min(1),
  chainId: z.string().min(1),
});

export const fetchProgramSource: ToolDefinition<typeof fetchProgramSourceInput> = {
  name: "fetchProgramSource",
  description:
    "Retrieve verified source (EVM), Solana program evidence (upgrade authority, Anchor IDL, OtterSec-verified Rust when linked), Move module ABI (Aptos/Sui), or Soroban contract metadata (Stellar) for a given chain address. Returns { ok, name, source, compiler, unavailableReason }. Never fabricate a result — if ok is false, the source was not available.",
  input: fetchProgramSourceInput,
  jsonSchema: jsonSchemaFrom(
    {
      address: { type: "string", description: "Chain-native address for the program or contract." },
      chainId: { type: "string", description: "Chain id, e.g. '1' for Ethereum, 'solana:mainnet', 'sui:mainnet'." },
    },
    ["address", "chainId"],
  ),
  handler: async ({ address, chainId }) => {
    const chain = CHAINS_BY_ID[chainId];
    if (!chain) return { ok: false, error: `Unknown chainId: ${chainId}` };
    const adapter = getAdapterForChain(chainId);
    if (!adapter) return { ok: false, error: `No adapter registered for chain ${chainId}` };

    if (chain.ecosystem === "evm") {
      const { status, data } = await fetchEvmExplorer({ action: "getsourcecode", address, chainid: chainId });
      if (status !== 200) return { ok: false, error: data?.error || `Explorer status ${status}` };
      const entry = data?.result?.[0];
      if (!entry) return { ok: false, error: "No source returned by explorer." };
      return {
        ok: Boolean(entry.SourceCode),
        name: entry.ContractName || "",
        compiler: entry.CompilerVersion || "",
        proxy: entry.Proxy === "1",
        impl: entry.Implementation || null,
        source: entry.SourceCode || "",
        abi: entry.ABI && entry.ABI !== "Contract source code not verified" ? entry.ABI : null,
        unavailableReason: entry.SourceCode ? undefined : "Contract source is not verified on this explorer.",
      };
    }

    return fetchEcosystemProgram({ ecosystem: chain.ecosystem as any, address, chain: chainId });
  },
};

// --- classifyAddress ----------------------------------------------------

const classifyAddressInput = z.object({
  address: z.string().min(1),
  chainId: z.string().min(1),
});

export const classifyAddress: ToolDefinition<typeof classifyAddressInput> = {
  name: "classifyAddress",
  description: "Determine whether an address is a wallet, contract/program, or unknown on the given chain. Use to confirm evidence type before requesting source.",
  input: classifyAddressInput,
  jsonSchema: jsonSchemaFrom(
    {
      address: { type: "string", description: "Chain-native address." },
      chainId: { type: "string", description: "Chain id." },
    },
    ["address", "chainId"],
  ),
  handler: async ({ address, chainId }) => {
    const adapter = getAdapterForChain(chainId);
    if (!adapter) return { ok: false, type: "unknown", error: `No adapter for chain ${chainId}` };
    const validation = adapter.validateAddress(address);
    if (!validation.ok) return { ok: false, type: "unknown", error: validation.hint || "Address failed validation." };
    const type = await adapter.classify(validation.normalized, chainId);
    return { ok: true, type, normalized: validation.normalized };
  },
};

// --- listRelatedPrograms ------------------------------------------------

const listRelatedProgramsInput = z.object({
  wallet: z.string().min(1),
  chainId: z.string().min(1),
});

export const listRelatedPrograms: ToolDefinition<typeof listRelatedProgramsInput> = {
  name: "listRelatedPrograms",
  description: "Discover contracts/programs related to a wallet on a given chain. Returns addresses plus relation labels (deployed, interacted, proxy_implementation). Never treats interacted contracts as owned/deployed.",
  input: listRelatedProgramsInput,
  jsonSchema: jsonSchemaFrom(
    {
      wallet: { type: "string", description: "Wallet address to search for deployments." },
      chainId: { type: "string", description: "Chain id." },
    },
    ["wallet", "chainId"],
  ),
  handler: async ({ wallet, chainId }) => {
    const chain = CHAINS_BY_ID[chainId];
    if (!chain) return { ok: false, error: `Unknown chainId: ${chainId}` };
    const { discoverOnChain } = await import("@/lib/server/walletDiscovery");
    try {
      const related = await discoverOnChain(wallet, chainId, true);
      return {
        ok: true,
        contracts: related.map((r) => r.address),
        related: related.map((r) => ({
          address: r.address,
          relation: r.relation,
          confidence: r.confidence,
          evidence: r.evidence,
        })),
      };
    } catch (error) {
      return { ok: false, error: (error as Error).message || `listRelatedPrograms failed for ${chain.ecosystem}.` };
    }
  },
};

// --- threatIntelLookup --------------------------------------------------

const threatIntelLookupInput = z.object({
  address: z.string().min(1).optional(),
  chain: z.string().optional(),
  severityAtLeast: z.enum(["info", "low", "medium", "high", "critical"]).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});

const SEVERITY_RANK: Record<string, number> = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };

export const threatIntelLookup: ToolDefinition<typeof threatIntelLookupInput> = {
  name: "threatIntelLookup",
  description: "Query the operator-configured threat intelligence feeds for alerts. Optionally filter by address, chain, and minimum severity. Returns { configured, alerts, sources }. When configured is false, no operator feeds are available — do not fabricate alerts.",
  input: threatIntelLookupInput,
  jsonSchema: jsonSchemaFrom(
    {
      address: { type: "string", description: "Optional address filter. Case-insensitive substring match." },
      chain: { type: "string", description: "Optional chain filter (chain id or name)." },
      severityAtLeast: { type: "string", enum: ["info", "low", "medium", "high", "critical"], description: "Minimum severity to include." },
      limit: { type: "integer", minimum: 1, maximum: 50, description: "Maximum number of alerts to return." },
    },
    [],
  ),
  handler: async ({ address, chain, severityAtLeast, limit }) => {
    const result = await collectThreatIntelViaConnectors({ moduleId: "agents" });
    if (!result.configured) return { configured: false, alerts: [], sources: result.sources };
    const min = severityAtLeast ? SEVERITY_RANK[severityAtLeast] : 0;
    const addr = address?.toLowerCase();
    const chainFilter = chain?.toLowerCase();
    const filtered = result.alerts.filter((alert) => {
      if (SEVERITY_RANK[alert.sev] < min) return false;
      if (addr && !alert.addr.toLowerCase().includes(addr)) return false;
      if (chainFilter && !String(alert.chain).toLowerCase().includes(chainFilter)) return false;
      return true;
    });
    return { configured: true, alerts: filtered.slice(0, limit || 20), sources: result.sources };
  },
};

// --- webResearchSearch --------------------------------------------------

const webResearchSearchInput = z.object({
  query: z.string().min(3).max(500),
  protocol: z.string().optional(),
  limit: z.number().int().min(1).max(20).optional(),
});

export const webResearchSearch: ToolDefinition<typeof webResearchSearchInput> = {
  name: "webResearchSearch",
  description:
    "Search connected Exa/Tavily connectors for public web research. Returns unverified_web hits with URLs. Never treat results as confirmed exploits. Returns { configured, hits, providersUsed, errors }.",
  input: webResearchSearchInput,
  jsonSchema: jsonSchemaFrom(
    {
      query: { type: "string", description: "Search query." },
      protocol: { type: "string", description: "Optional protocol name for context." },
      limit: { type: "integer", minimum: 1, maximum: 20 },
    },
    ["query"],
  ),
  handler: async ({ query, protocol, limit }) => {
    const { runWebResearch } = await import("@/lib/server/connectors/capabilities/webResearch");
    const result = await runWebResearch({
      query: {
        query: protocol ? `${protocol} ${query}` : query,
        intent: "generic",
        filters: { maxResults: limit || 8 },
        prefer: { depth: "standard" },
      },
      moduleId: "agents",
    });
    return {
      configured: result.providersUsed.length > 0,
      verificationStatus: "unverified_web",
      hits: result.hits,
      providersUsed: result.providersUsed,
      errors: result.errors,
    };
  },
};

// --- getAuditRulePack ---------------------------------------------------

const getAuditRulePackInput = z.object({
  ecosystem: EcosystemEnum,
  chainId: z.string().optional(),
});

export const getAuditRulePack: ToolDefinition<typeof getAuditRulePackInput> = {
  name: "getAuditRulePack",
  description: "Return the ecosystem-specific rule pack describing which patterns to audit for. Call this before analyzing evidence from a chain you have not audited in this conversation.",
  input: getAuditRulePackInput,
  jsonSchema: jsonSchemaFrom(
    {
      ecosystem: { type: "string", enum: ["evm", "solana", "stellar", "aptos", "sui", "cosmwasm", "near"], description: "Ecosystem id." },
      chainId: { type: "string", description: "Chain id from the context block; adds chain-specific rules (e.g. Arc)." },
    },
    ["ecosystem"],
  ),
  handler: async ({ ecosystem, chainId }) => {
    const adapter = ADAPTERS_BY_ECOSYSTEM[ecosystem as EcosystemId];
    if (!adapter) return { ok: false, error: `Unknown ecosystem ${ecosystem}` };
    return { ok: true, ecosystem, rulePack: adapter.auditRulePack(chainId) };
  },
};

// --- Registry -----------------------------------------------------------

export const ALL_TOOLS: ToolDefinition[] = [
  fetchProgramSource,
  classifyAddress,
  listRelatedPrograms,
  threatIntelLookup,
  webResearchSearch,
  getAuditRulePack,
];

export function toolsByName(names?: string[]): ToolDefinition[] {
  if (!names) return ALL_TOOLS;
  const set = new Set(names);
  return ALL_TOOLS.filter((tool) => set.has(tool.name));
}

// unused helper kept for internal consumers wanting a default adapter list
export function evmDefaultAdapter() {
  return getAdapter("evm");
}
