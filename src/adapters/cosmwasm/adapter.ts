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

// Bech32-ish. Prefix + '1' + 38-58 chars. Cosmos hub uses 39 char body, contracts 59.
const COSMWASM_ADDR = /^[a-z]{2,10}1[02-9ac-hj-np-z]{38,58}$/;

export const COSMWASM_META: EcosystemMeta = {
  id: "cosmwasm",
  label: "CosmWasm",
  language: "Rust (CosmWasm)",
  syntax: "rust",
  icon: "⚛",
  color: "#5064FB",
  description:
    "Cosmos chains running CosmWasm smart contracts (Rust → WASM). Bech32 addresses like neutron1…, osmo1….",
};

export const COSMWASM_CHAINS: Chain[] = [
  { id: "cosmos:neutron-1", ecosystem: "cosmwasm", name: "Neutron", short: "NTRN", color: "#0A0A23", rpcUrl: "https://neutron-api.polkachu.com", nativeSymbol: "NTRN" },
  { id: "cosmos:osmosis-1", ecosystem: "cosmwasm", name: "Osmosis", short: "OSMO", color: "#5C1AB7", rpcUrl: "https://lcd.osmosis.zone", nativeSymbol: "OSMO" },
  { id: "cosmos:juno-1", ecosystem: "cosmwasm", name: "Juno", short: "JUNO", color: "#F0827D", rpcUrl: "https://juno-api.polkachu.com", nativeSymbol: "JUNO" },
  { id: "cosmos:stargaze-1", ecosystem: "cosmwasm", name: "Stargaze", short: "STARS", color: "#DB2777", rpcUrl: "https://rest.stargaze-apis.com", nativeSymbol: "STARS" },
  { id: "cosmos:pion-1", ecosystem: "cosmwasm", name: "Neutron Testnet", short: "PION", color: "#0A0A23", rpcUrl: "https://rest-palvus.pion-1.ntrn.tech", nativeSymbol: "NTRN", isTestnet: true },
];

const COSMWASM_VECTORS: AttackVector[] = [
  { id: "cw_missing_admin_check", name: "Missing Admin Check", icon: "🔓", color: "#ef4444",
    desc: "An execute handler mutates config or moves funds without verifying info.sender against the stored admin/owner.",
    params: [{ key: "handler", label: "Execute Handler", placeholder: "e.g. update_config" }, { key: "admin", label: "Expected Admin", placeholder: "cosmos1…" }],
    techNote: "Requires: handler skips owner check or relies on a mutable field never initialized." },
  { id: "cw_reply_state", name: "Reply / SubMsg State Race", icon: "🔁", color: "#eab308",
    desc: "State written before a submessage is not re-checked in the reply handler, letting an intermediate call corrupt invariants.",
    params: [{ key: "submsgId", label: "SubMsg reply_id", placeholder: "e.g. 1" }],
    techNote: "Requires: reply_on = Always/Success with unchecked state assumptions." },
  { id: "cw_migrate_unrestricted", name: "Unrestricted Migrate", icon: "🚚", color: "#fb923c",
    desc: "Contract admin can migrate to arbitrary code_id, silently swapping logic and draining balances.",
    params: [{ key: "codeId", label: "Target code_id", placeholder: "e.g. 4213" }],
    techNote: "Requires: instantiate set an admin without a governance/timelock guard." },
  { id: "cw_ibc_ack_forge", name: "IBC Ack / Timeout Handling", icon: "🌉", color: "#60a5fa",
    desc: "Cross-chain ack or timeout handler trusts packet data without validating channel/port, enabling spoofed refunds.",
    params: [{ key: "channel", label: "Channel", placeholder: "channel-0" }],
    techNote: "Requires: IBC entry points skip channel/port allowlist checks." },
];

async function explorer(body: Record<string, unknown>) {
  const response = await fetch("/api/explorer", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.error) throw new Error(data?.error ?? "CosmWasm explorer request failed");
  return data;
}

export const cosmwasmAdapter: ChainAdapter = {
  ecosystem: COSMWASM_META,
  chains: COSMWASM_CHAINS,

  validateAddress(address): AddressValidation {
    const normalized = address.trim();
    if (!COSMWASM_ADDR.test(normalized)) {
      return { ok: false, normalized, hint: "CosmWasm addresses look like <prefix>1… (bech32)." };
    }
    return { ok: true, normalized };
  },

  async classify(address, chainId): Promise<AddressType> {
    const chain = COSMWASM_CHAINS.find((c) => c.id === chainId);
    if (!chain?.rpcUrl) return "unknown";
    try {
      const res = await fetch(`${chain.rpcUrl}/cosmwasm/wasm/v1/contract/${address}`);
      if (res.ok) return "contract";
      // 404 / 400 => not a contract
      return "wallet";
    } catch {
      return "unknown";
    }
  },

  async fetchProgram(address, chainId): Promise<ProgramArtifact> {
    let lookupFailed = false;
    try {
      const d = await explorer({ ecosystem: "cosmwasm", chain: chainId, op: "getContract", address });
      if (d?.ok) {
        return {
          ok: true,
          name: d.name || "CosmWasm Contract",
          source: d.source || "",
          compiler: d.compiler || "cosmwasm-std",
          proxy: false,
          impl: null,
          abi: d.abi ?? null,
          unavailableReason: d.source ? undefined : "CosmWasm WASM found on-chain. Rust source is not on-chain unless the developer published a SourceScan/GitHub link.",
        };
      }
    } catch {
      lookupFailed = true;
    }
    return {
      lookupFailed,

      ok: false, name: "", source: "", compiler: "", proxy: false, impl: null,
      unavailableReason: "Chain LCD returned no contract at this address.",
    };
  },

  async listRelatedPrograms(wallet, chainId): Promise<RelatedProgram[]> {
    try {
      const d = await explorer({ ecosystem: "cosmwasm", chain: chainId, op: "getCreatorContracts", address: wallet });
      if (d?.ok && Array.isArray(d.contracts)) {
        return asDeployedPrograms(d.contracts, chainId, "CosmWasm LCD contracts/creator endpoint.");
      }
    } catch { /* ignore */ }
    return [];
  },

  attackVectors: () => COSMWASM_VECTORS,

  explorerUrl(address, chainId) {
    const map: Record<string, string> = {
      "cosmos:neutron-1": "https://www.mintscan.io/neutron/wasm/contract",
      "cosmos:osmosis-1": "https://www.mintscan.io/osmosis/wasm/contract",
      "cosmos:juno-1": "https://www.mintscan.io/juno/wasm/contract",
      "cosmos:stargaze-1": "https://www.mintscan.io/stargaze/wasm/contract",
      "cosmos:pion-1": "https://neutron.celat.one/pion-1/contracts",
    };
    return `${map[chainId] ?? "https://www.mintscan.io/cosmos/account"}/${address}`;
  },

  walletConnectors: () => [
    { id: "keplr", name: "Keplr", installUrl: "https://keplr.app" },
    { id: "leap", name: "Leap", installUrl: "https://leapwallet.io" },
    { id: "cosmostation", name: "Cosmostation" },
  ],

  auditRulePack: () => `
CosmWasm audit checklist:
- Admin / owner checks on every execute handler (info.sender vs stored admin)
- Migrate entry point: set admin to a governance/timelock, or disable via no-admin instantiate
- Reply handlers: verify state invariants held across SubMsg boundaries; check reply_id switch is exhaustive
- SubMsg reply_on = Always vs Success: refunds/rollbacks on failure branches
- Funds handling: use info.funds and one_coin() helpers, reject unexpected denoms
- Integer math: Uint128 / Decimal checked_add / checked_sub / checked_div; avoid raw arithmetic on user input
- Storage: cw-storage-plus Item/Map keys collision-free; no unbounded loops over Map<_, _>
- Queries: SmartQuery return types validated; avoid trusting foreign contract responses blindly
- IBC entry points (ibc_channel_open/connect/receive/ack/timeout): channel/port allowlists; packet auth
- Reentrancy analog: state persisted before SubMsg dispatch, invariants revalidated in reply
- CW20/CW721 receive hooks: msg deserialization gates and sender validation
`.trim(),
};
