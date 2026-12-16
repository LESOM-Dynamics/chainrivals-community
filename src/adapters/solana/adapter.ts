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

// Solana addresses are base58, 32-44 chars, no 0/O/I/l
const SOLANA_ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export const SOLANA_META: EcosystemMeta = {
  id: "solana",
  label: "Solana",
  language: "Rust / Anchor (BPF)",
  syntax: "rust",
  icon: "◎",
  color: "#14F195",
  description:
    "Solana programs (Rust / Anchor). Accounts and programs share the same base58 address space.",
};

export const SOLANA_CHAINS: Chain[] = [
  { id: "solana:mainnet", ecosystem: "solana", name: "Solana Mainnet", short: "SOL", color: "#14F195", rpcUrl: "https://api.mainnet-beta.solana.com", nativeSymbol: "SOL", isTestnet: false },
  { id: "solana:devnet", ecosystem: "solana", name: "Solana Devnet", short: "SOL-D", color: "#14F195", rpcUrl: "https://api.devnet.solana.com", nativeSymbol: "SOL", isTestnet: true },
];

const SOLANA_VECTORS: AttackVector[] = [
  {
    id: "missing_signer",
    name: "Missing Signer Check",
    icon: "🔓",
    color: "#eab308",
    desc: "Instruction handler treats an account as authorized without verifying is_signer, allowing arbitrary callers to spoof authority.",
    params: [
      { key: "ix", label: "Instruction", placeholder: "e.g. withdraw, close_account" },
      { key: "account", label: "Account expected to sign", placeholder: "e.g. authority" },
    ],
    techNote: "Requires: handler skips AccountInfo.is_signer or Anchor Signer<'_> check.",
  },
  {
    id: "account_confusion",
    name: "Account Type Confusion",
    icon: "🎭",
    color: "#ef4444",
    desc: "Handler dereferences an account without verifying its owner or discriminator, letting an attacker substitute an unrelated account.",
    params: [
      { key: "ix", label: "Instruction", placeholder: "e.g. process_stake" },
      { key: "account", label: "Substituted Account", placeholder: "PDA / SPL account" },
    ],
    techNote: "Requires: missing owner check, or Anchor #[account(owner=…)] constraint absent.",
  },
  {
    id: "pda_collision",
    name: "PDA Seed Collision",
    icon: "🧬",
    color: "#fb923c",
    desc: "Two seed schemes derive the same PDA, allowing one code path to overwrite state controlled by another.",
    params: [
      { key: "seedsA", label: "Seeds A", placeholder: "e.g. [b'vault', user]" },
      { key: "seedsB", label: "Seeds B", placeholder: "e.g. [b'vault', user, treasury]" },
    ],
    techNote: "Requires: variable-length seed concatenation without domain separators.",
  },
  {
    id: "cpi_privilege",
    name: "CPI Privilege Escalation",
    icon: "🚨",
    color: "#f97316",
    desc: "Program forwards signer seeds on a cross-program invocation to a callee that acts on behalf of an unintended authority.",
    params: [
      { key: "callee", label: "Callee Program", placeholder: "Program ID" },
      { key: "seeds", label: "Forwarded Signer Seeds", placeholder: "e.g. [b'vault', bump]" },
    ],
    techNote: "Requires: invoke_signed with over-broad seeds or missing target program check.",
  },
  {
    id: "arbitrary_cpi",
    name: "Arbitrary CPI Target",
    icon: "📡",
    color: "#a855f7",
    desc: "Handler invokes a program id taken from an untrusted account, letting an attacker redirect CPI to a malicious program.",
    params: [
      { key: "ix", label: "Instruction", placeholder: "e.g. route, flash_loan" },
      { key: "program_account", label: "Program account field", placeholder: "e.g. swap_program" },
    ],
    techNote: "Requires: missing Program<'info, Expected> / address constraint on CPI target.",
  },
  {
    id: "reinit_close",
    name: "Reinit / Close-Recreate",
    icon: "♻️",
    color: "#06b6d4",
    desc: "Initialize can run twice, or a closed account can be recreated with attacker-controlled state before dependents notice.",
    params: [
      { key: "ix", label: "Initialize / close ix", placeholder: "e.g. initialize, close_vault" },
      { key: "account", label: "State account", placeholder: "e.g. vault" },
    ],
    techNote: "Requires: missing init_if_needed guards, or close without zeroing discriminators / lamport destination checks.",
  },
  {
    id: "token_authority",
    name: "Token Authority Confusion",
    icon: "🪙",
    color: "#e11d48",
    desc: "SPL token account mint, owner, or delegate is not validated, so attacker-controlled ATAs drain vaults or mint authorities.",
    params: [
      { key: "ix", label: "Instruction", placeholder: "e.g. withdraw_tokens" },
      { key: "token_account", label: "Token account", placeholder: "e.g. vault_ata" },
    ],
    techNote: "Requires: missing mint/owner/delegate constraints or TokenAccount vs AccountInfo misuse.",
  },
];

async function explorer(body: Record<string, unknown>) {
  const response = await fetch("/api/explorer", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.error) throw new Error(data?.error ?? "Solana explorer request failed");
  return data;
}

async function isProgram(address: string, chainId: string): Promise<AddressType> {
  try {
    const d = await explorer({ ecosystem: "solana", chain: chainId, op: "classify", address });
    return d?.type === "contract" || d?.type === "wallet" ? d.type : "unknown";
  } catch {
    return "unknown";
  }
}

export const solanaAdapter: ChainAdapter = {
  ecosystem: SOLANA_META,
  chains: SOLANA_CHAINS,

  validateAddress(address): AddressValidation {
    const normalized = address.trim();
    if (!SOLANA_ADDR.test(normalized)) {
      return { ok: false, normalized, hint: "Solana addresses are 32–44 base58 chars." };
    }
    return { ok: true, normalized };
  },

  async classify(address, chainId): Promise<AddressType> {
    if (!SOLANA_CHAINS.some((c) => c.id === chainId)) return "unknown";
    return isProgram(address, chainId);
  },

  async fetchProgram(address, chainId): Promise<ProgramArtifact> {
    try {
      const d = await explorer({ ecosystem: "solana", chain: chainId, op: "getProgram", address });
      return {
        ok: true,
        name: d.name || "Solana Program",
        source: d.source || "",
        compiler: d.compiler || "solana-bpf",
        proxy: false,
        impl: null,
        abi: d.idl ?? null,
        unavailableReason: d.unavailableReason,
      };
    } catch (error) {
      return {
        lookupFailed: true,
        ok: false, name: "", source: "", compiler: "", proxy: false, impl: null,
        unavailableReason: (error as Error)?.message || "Solana RPC did not return program data. Source-level audit unavailable.",
      };
    }
  },

  async listRelatedPrograms(wallet, chainId): Promise<RelatedProgram[]> {
    try {
      const data = await explorer({ ecosystem: "solana", chain: chainId, op: "getWalletPrograms", address: wallet });
      if (data?.ok && Array.isArray(data.programs)) {
        return asDeployedPrograms(data.programs, chainId, "Solana program indexer: programs linked to this wallet.");
      }
    } catch { /* ignore */ }
    return [];
  },

  attackVectors: () => SOLANA_VECTORS,

  explorerUrl(address, chainId) {
    const cluster = chainId === "solana:devnet" ? "?cluster=devnet" : "";
    return `https://explorer.solana.com/address/${address}${cluster}`;
  },

  walletConnectors: () => [
    { id: "phantom", name: "Phantom", installUrl: "https://phantom.app" },
    { id: "backpack", name: "Backpack", installUrl: "https://backpack.app" },
    { id: "solflare", name: "Solflare" },
  ],

  auditRulePack: () => `
Solana / Anchor (Rust) audit checklist for builders:
- Signer checks: every authority account verified with AccountInfo.is_signer or Anchor Signer<'_>
- Owner checks: every deserialized account has expected program owner (Anchor #[account(owner=…)])
- Account discriminators (Anchor) present and validated before any state mutation
- PDA seed schemes: collision-free, include domain separators, bump verified with find_program_address / seeds constraints
- CPI: invoke_signed seeds never leak authority; target program id is constrained (no attacker-chosen program accounts)
- Arbitrary CPI: Program<'info, T> / address= constraints on every CPI callee
- Arithmetic: checked_add / checked_sub / checked_mul; no unchecked u64 math on lamports or token amounts
- Rent: accounts remain rent-exempt after mutations; close_account correctly zeroes data and transfers lamports to a safe destination
- Reinitialization / close-recreate: initialize guarded; closed accounts cannot be recreated with stale trust
- Anchor constraints: #[account(mut, has_one=…, constraint=…)] cover all invariants stated in comments/docs
- SPL token confusion: mint, owner, and delegate validated; prefer TokenAccount / InterfaceAccount over raw AccountInfo
- Sysvar spoofing: Clock / Rent / Instructions sysvars come from well-known addresses, not user accounts
- Upgrade authority: treat mutable upgrade authority as critical centralization / rug surface in the report
- Prefer findings grounded in verified Rust source or on-chain IDL; if only metadata is present, keep scores conservative and label evidence limits
`.trim(),
};
