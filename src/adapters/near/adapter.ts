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

// NEAR account IDs: named (alice.near, sub.alice.near, 2-64 chars, lowercase alnum/-_ separated by '.')
// or implicit accounts (64 lowercase hex).
const NEAR_IMPLICIT = /^[0-9a-f]{64}$/;
const NEAR_NAMED = /^(?=.{2,64}$)([a-z0-9]+([-_][a-z0-9]+)*)(\.[a-z0-9]+([-_][a-z0-9]+)*)*$/;

export const NEAR_META: EcosystemMeta = {
  id: "near",
  label: "NEAR",
  language: "Rust / TS (NEAR SDK)",
  syntax: "rust",
  icon: "◈",
  color: "#00EC97",
  description:
    "NEAR Protocol accounts and contracts. Named accounts (alice.near) or 64-char hex implicit accounts.",
};

export const NEAR_CHAINS: Chain[] = [
  { id: "near:mainnet", ecosystem: "near", name: "NEAR Mainnet", short: "NEAR", color: "#00EC97", rpcUrl: "https://rpc.mainnet.fastnear.com", nativeSymbol: "NEAR" },
  { id: "near:testnet", ecosystem: "near", name: "NEAR Testnet", short: "NEAR-T", color: "#00EC97", rpcUrl: "https://rpc.testnet.fastnear.com", nativeSymbol: "NEAR", isTestnet: true },
];

const NEAR_VECTORS: AttackVector[] = [
  { id: "near_missing_predecessor", name: "Missing predecessor_account_id check", icon: "🔓", color: "#ef4444",
    desc: "A change method performs privileged action without asserting env::predecessor_account_id() against the stored owner.",
    params: [{ key: "method", label: "Change method", placeholder: "e.g. set_owner" }, { key: "owner", label: "Expected owner", placeholder: "alice.near" }],
    techNote: "Requires: method skips owner check or trusts signer_account_id inside a cross-contract call." },
  { id: "near_callback_gas", name: "Callback / Promise Result Trust", icon: "🔁", color: "#eab308",
    desc: "Callback assumes previous Promise succeeded and mutates state without inspecting env::promise_result().",
    params: [{ key: "callback", label: "Callback method", placeholder: "e.g. on_ft_transfer" }],
    techNote: "Requires: #[private] callback without PromiseResult::Successful match." },
  { id: "near_reentrancy", name: "Async Reentrancy (Promise Chain)", icon: "🌀", color: "#fb923c",
    desc: "Cross-contract call returns before state is finalized, allowing a second entry-point call to observe stale state and double-spend.",
    params: [{ key: "target", label: "External contract", placeholder: "e.g. ft.token.near" }],
    techNote: "Requires: state updated in the callback rather than before the outgoing Promise." },
  { id: "near_storage_griefing", name: "Storage Staking Griefing", icon: "💾", color: "#60a5fa",
    desc: "Attacker inflates contract storage via user-controlled keys, forcing the contract to run out of storage stake and brick.",
    params: [{ key: "map", label: "Growable collection", placeholder: "e.g. LookupMap<AccountId, _>" }],
    techNote: "Requires: no per-caller storage deposit accounting (NEP-145)." },
];

async function explorer(body: Record<string, unknown>) {
  const response = await fetch("/api/explorer", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.error) throw new Error(data?.error ?? "NEAR explorer request failed");
  return data;
}

export const nearAdapter: ChainAdapter = {
  ecosystem: NEAR_META,
  chains: NEAR_CHAINS,

  validateAddress(address): AddressValidation {
    const normalized = address.trim();
    if (!NEAR_IMPLICIT.test(normalized) && !NEAR_NAMED.test(normalized)) {
      return { ok: false, normalized, hint: "NEAR accounts are named (alice.near) or 64-char hex implicit accounts." };
    }
    return { ok: true, normalized };
  },

  async classify(address, chainId): Promise<AddressType> {
    if (!NEAR_CHAINS.some((c) => c.id === chainId)) return "unknown";
    try {
      const d = await explorer({ ecosystem: "near", chain: chainId, op: "classify", address });
      return d?.type === "contract" || d?.type === "wallet" ? d.type : "unknown";
    } catch {
      return "unknown";
    }
  },

  async fetchProgram(address, chainId): Promise<ProgramArtifact> {
    try {
      const d = await explorer({ ecosystem: "near", chain: chainId, op: "getContract", address });
      return {
        ok: true,
        name: d.name || `NEAR contract @ ${address}`,
        source: d.source || "",
        compiler: d.compiler || "near-sdk",
        proxy: false,
        impl: null,
        abi: d.abi ?? null,
        unavailableReason: "NEAR contract WASM verified on-chain. Rust/TS source is not on-chain; review is based on account state, access keys, and NEP-330 source metadata when published.",
      };
    } catch (error) {
      return {
        lookupFailed: true,
        ok: false, name: "", source: "", compiler: "", proxy: false, impl: null,
        unavailableReason: (error as Error)?.message || "NEAR RPC returned no code for this account.",
      };
    }
  },

  async listRelatedPrograms(wallet, chainId): Promise<RelatedProgram[]> {
    try {
      const d = await explorer({ ecosystem: "near", chain: chainId, op: "getSubAccountContracts", address: wallet });
      if (d?.ok && Array.isArray(d.contracts)) {
        return asDeployedPrograms(
          d.contracts,
          chainId,
          "NEAR indexer or account-with-code self mapping.",
          "medium",
        );
      }
    } catch { /* ignore */ }
    return [];
  },

  attackVectors: () => NEAR_VECTORS,

  explorerUrl(address, chainId) {
    const base = chainId === "near:testnet" ? "https://testnet.nearblocks.io" : "https://nearblocks.io";
    return `${base}/address/${address}`;
  },

  walletConnectors: () => [
    { id: "meteor", name: "Meteor Wallet", installUrl: "https://meteorwallet.app" },
    { id: "mynearwallet", name: "MyNearWallet", installUrl: "https://mynearwallet.com" },
    { id: "here", name: "HERE Wallet" },
  ],

  auditRulePack: () => `
NEAR Protocol audit checklist:
- Ownership: every #[payable] / change method asserts env::predecessor_account_id() == owner
- Never trust env::signer_account_id() for authorization inside cross-contract callbacks
- #[private] on all callback methods so only the contract itself can invoke them
- Promise chains: inspect env::promise_result(i) with PromiseResult::Successful before mutating state
- State-before-Promise: update state after successful callback, not before the outgoing Promise (async reentrancy)
- Storage staking (NEP-145): charge storage_deposit for user-inserted keys to avoid griefing
- Attached deposits: assert_one_yocto() on privileged methods; validate env::attached_deposit()
- Integer math: use u128 checked_add / checked_sub / checked_mul, avoid saturating math on balances
- Panics refund gas but keep state; ensure invariants hold on partial promise failure
- Access keys: full-access vs function-call access keys documented; no full-access keys on privileged accounts
- FT/NFT standards (NEP-141/171): ft_on_transfer / nft_on_transfer sender + msg validation
`.trim(),
};
