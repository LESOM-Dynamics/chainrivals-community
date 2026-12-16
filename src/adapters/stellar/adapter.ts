import type {
  ChainAdapter,
  EcosystemMeta,
  Chain,
  AttackVector,
  ProgramArtifact,
  AddressValidation,
  AddressType,
  RelatedProgram,
} from "../types";
import { asDeployedPrograms } from "../types";

// Stellar/Soroban addresses:
//   G... — account (wallet), 56 chars base32
//   C... — Soroban contract, 56 chars base32
const STELLAR_ADDR = /^[GC][A-Z2-7]{55}$/;

export const STELLAR_META: EcosystemMeta = {
  id: "stellar",
  label: "Stellar",
  language: "Rust (Soroban)",
  syntax: "rust",
  icon: "★",
  color: "#7D00FF",
  description:
    "Stellar network with Soroban smart contracts (Rust → WASM). Accounts start with G, contracts with C.",
};

export const STELLAR_CHAINS: Chain[] = [
  { id: "stellar:mainnet", ecosystem: "stellar", name: "Stellar Mainnet", short: "XLM", color: "#7D00FF", nativeSymbol: "XLM", isTestnet: false },
  { id: "stellar:testnet", ecosystem: "stellar", name: "Stellar Testnet", short: "XLM-T", color: "#7D00FF", nativeSymbol: "XLM", isTestnet: true },
  { id: "stellar:futurenet", ecosystem: "stellar", name: "Futurenet", short: "FUT", color: "#B47CFF", nativeSymbol: "XLM", isTestnet: true },
];


const STELLAR_VECTORS: AttackVector[] = [
  {
    id: "soroban_auth_bypass",
    name: "Soroban Auth Tree Bypass",
    icon: "🔐",
    color: "#ef4444",
    desc: "Skip a required require_auth on a sub-invocation and inherit parent authorization to move funds you should not control.",
    params: [
      { key: "targetFn", label: "Target Function", placeholder: "e.g. transfer, mint" },
      { key: "authAddr", label: "Expected Authorizer", placeholder: "G… address" },
    ],
    techNote: "Requires: sub-invocation lacks require_auth or auth tree over-approves.",
  },
  {
    id: "storage_ttl_grief",
    name: "Storage TTL / Bump Griefing",
    icon: "⏳",
    color: "#eab308",
    desc: "Force premature expiration of Temporary storage entries the contract depends on, causing failed reads or state loss.",
    params: [
      { key: "storageKey", label: "Storage Key", placeholder: "e.g. USER_BALANCE(G…)" },
      { key: "tier", label: "Storage Tier", placeholder: "Temporary | Persistent | Instance" },
    ],
    techNote: "Requires: Temporary storage without bump_ttl on critical reads.",
  },
  {
    id: "trustline_assumption",
    name: "Trustline / Asset Assumption",
    icon: "🪙",
    color: "#60a5fa",
    desc: "Exploit contract assuming a wrapped Stellar Asset has canonical decimals/authorization flags without validating asset metadata.",
    params: [
      { key: "asset", label: "Wrapped Asset", placeholder: "e.g. USDC:GA5Z…" },
      { key: "flag", label: "Auth Flag", placeholder: "e.g. AUTH_REQUIRED" },
    ],
    techNote: "Requires: contract uses Stellar Asset Contract without checking flags/decimals.",
  },
];

async function explorer(body: Record<string, unknown>) {
  const response = await fetch("/api/explorer", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.error) throw new Error(data?.error ?? "Stellar explorer request failed");
  return data;
}

export const stellarAdapter: ChainAdapter = {
  ecosystem: STELLAR_META,
  chains: STELLAR_CHAINS,

  validateAddress(address): AddressValidation {
    const normalized = address.trim().toUpperCase();
    if (!STELLAR_ADDR.test(normalized)) {
      return { ok: false, normalized: address.trim(), hint: "Stellar addresses are 56 chars starting with G (account) or C (contract)." };
    }
    return { ok: true, normalized };
  },

  async classify(address): Promise<AddressType> {
    const c = address.trim().toUpperCase();
    if (c.startsWith("C")) return "contract";
    if (c.startsWith("G")) return "wallet";
    return "unknown";
  },

  async fetchProgram(address, chainId): Promise<ProgramArtifact> {
    let lookupFailed = false;
    if (!address.trim().toUpperCase().startsWith("C")) {
      return {
        ok: false, name: "", source: "", compiler: "", proxy: false, impl: null,
        unavailableReason: "Not a Soroban contract address (must start with C).",
      };
    }
    try {
      const d = await explorer({ ecosystem: "stellar", chain: chainId, op: "getContractCode", address });
      if (d?.ok) {
        return {
          ok: true,
          name: d.name || "Soroban Contract",
          source: d.source || "",
          compiler: d.compiler || "soroban-sdk",
          proxy: false,
          impl: null,
          unavailableReason: d.source ? undefined : "Soroban contract WASM found. Source is not published on-chain unless the developer uploaded it.",
        };
      }
    } catch {
      lookupFailed = true;
    }
    return {
      lookupFailed,

      ok: false, name: "", source: "", compiler: "", proxy: false, impl: null,
      unavailableReason: "Soroban RPC did not return contract code. Source-level audit unavailable.",
    };
  },

  async listRelatedPrograms(wallet, chainId): Promise<RelatedProgram[]> {
    try {
      const data = await explorer({ ecosystem: "stellar", chain: chainId, op: "getWalletContracts", address: wallet });
      if (data?.ok && Array.isArray(data.contracts)) {
        return asDeployedPrograms(data.contracts, chainId, "Stellar contract indexer: contracts linked to this wallet.");
      }
    } catch { /* ignore */ }
    return [];
  },

  attackVectors: () => STELLAR_VECTORS,

  explorerUrl(address, chainId) {
    const base =
      chainId === "stellar:testnet" ? "https://stellar.expert/explorer/testnet"
      : chainId === "stellar:futurenet" ? "https://stellar.expert/explorer/futurenet"
      : "https://stellar.expert/explorer/public";
    const kind = address.trim().toUpperCase().startsWith("C") ? "contract" : "account";
    return `${base}/${kind}/${address}`;
  },

  walletConnectors: () => [
    { id: "freighter", name: "Freighter", installUrl: "https://freighter.app" },
    { id: "albedo", name: "Albedo", installUrl: "https://albedo.link" },
    { id: "xbull", name: "xBull" },
  ],

  auditRulePack: () => `
Stellar / Soroban audit checklist:
- Authorization: every privileged operation calls require_auth or require_auth_for_args on the correct address
- Auth trees: sub-invocations authorize independently (no accidental parent-auth inheritance)
- Storage tiering: Temporary vs Persistent vs Instance chosen correctly; TTL bumped for long-lived data
- Cross-contract calls: return values validated, no blind trust of foreign contract responses
- Classic Stellar interop: wrapped SAC assets checked for AUTH_REQUIRED/AUTH_REVOCABLE/AUTH_CLAWBACK_ENABLED flags and decimals
- Admin roles: single-key admin risk; migration/upgrade paths
- Integer arithmetic: i128/u128 overflow via checked_add/checked_sub, avoid panic-on-overflow reliance
- Event emission: all state changes emit events for observability
- Panics inside contracts abort the whole tx; ensure no DoS via forced panics on user input
`.trim(),
};
