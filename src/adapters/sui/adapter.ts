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

const SUI_ADDR = /^0x[a-fA-F0-9]{1,64}$/;

export const SUI_META: EcosystemMeta = {
  id: "sui",
  label: "Sui",
  language: "Move (Sui)",
  syntax: "rust",
  icon: "◈",
  color: "#4DA2FF",
  description: "Sui network with object-centric Move. Addresses are hex up to 64 chars.",
};

export const SUI_CHAINS: Chain[] = [
  { id: "sui:mainnet", ecosystem: "sui", name: "Sui Mainnet", short: "SUI", color: "#4DA2FF", rpcUrl: "https://fullnode.mainnet.sui.io", nativeSymbol: "SUI" },
  { id: "sui:testnet", ecosystem: "sui", name: "Sui Testnet", short: "SUI-T", color: "#4DA2FF", rpcUrl: "https://fullnode.testnet.sui.io", nativeSymbol: "SUI", isTestnet: true },
];

const SUI_VECTORS: AttackVector[] = [
  { id: "object_hijack", name: "Object Ownership Hijack", icon: "📦", color: "#ef4444",
    desc: "A public transfer or share operation allows an attacker to take ownership of an object holding value.",
    params: [{ key: "object", label: "Object Type", placeholder: "0x…::vault::Share" }],
    techNote: "Requires: transfer::public_transfer callable without owner check." },
  { id: "shared_race", name: "Shared Object Race", icon: "🏁", color: "#fb923c",
    desc: "Two entry functions mutating the same shared object interleave and violate an invariant.",
    params: [{ key: "shared", label: "Shared Object", placeholder: "e.g. Pool" }],
    techNote: "Requires: invariant assumed atomic across entries but not enforced." },
  { id: "capability_scope", name: "Capability Overscope", icon: "🎫", color: "#eab308",
    desc: "A capability object grants more privileges than intended and can be forwarded to a hostile module.",
    params: [{ key: "cap", label: "Capability", placeholder: "AdminCap" }],
    techNote: "Requires: capability without narrow scoping to a specific object id." },
];

async function explorer(body: Record<string, unknown>) {
  const response = await fetch("/api/explorer", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.error) throw new Error(data?.error ?? "Sui explorer request failed");
  return data;
}

export const suiAdapter: ChainAdapter = {
  ecosystem: SUI_META,
  chains: SUI_CHAINS,

  validateAddress(address): AddressValidation {
    const normalized = address.trim();
    if (!SUI_ADDR.test(normalized)) {
      return { ok: false, normalized, hint: "Sui addresses are 0x + up to 64 hex chars." };
    }
    return { ok: true, normalized };
  },

  async classify(address, chainId): Promise<AddressType> {
    try {
      const d = await explorer({ ecosystem: "sui", chain: chainId, op: "getPackage", address });
      if (d?.ok) return "contract";
      return d?.error?.includes("not configured") ? "unknown" : "wallet";
    } catch {
      return "unknown";
    }
  },

  async fetchProgram(address, chainId): Promise<ProgramArtifact> {
    let lookupFailed = false;
    try {
      const d = await explorer({ ecosystem: "sui", chain: chainId, op: "getPackage", address });
      if (d?.ok) {
        return {
          ok: true,
          name: d.name || "Sui Package",
          source: d.source || "",
          compiler: d.compiler || "move",
          proxy: false,
          impl: null,
          abi: d.abi ?? null,
          unavailableReason: d.source ? undefined : "Sui package modules found. Source is not on-chain.",
        };
      }
    } catch {
      lookupFailed = true;
    }
    return {
      lookupFailed,

      ok: false, name: "", source: "", compiler: "", proxy: false, impl: null,
      unavailableReason: "Sui fullnode returned no package modules.",
    };
  },

  async listRelatedPrograms(wallet, chainId): Promise<RelatedProgram[]> {
    try {
      const data = await explorer({ ecosystem: "sui", chain: chainId, op: "getWalletPackages", address: wallet });
      if (Array.isArray(data?.packages)) {
        return asDeployedPrograms(
          data.packages,
          chainId,
          "Sui published packages from recent FromAddress transactions.",
        );
      }
    } catch {
      // ignore
    }
    return [];
  },

  attackVectors: () => SUI_VECTORS,

  explorerUrl(address, chainId) {
    const net = chainId === "sui:testnet" ? "testnet" : "mainnet";
    return `https://suiscan.xyz/${net}/object/${address}`;
  },

  walletConnectors: () => [
    { id: "suiet", name: "Suiet" },
    { id: "slush", name: "Slush", installUrl: "https://slush.app" },
    { id: "ethos", name: "Ethos" },
  ],

  auditRulePack: () => `
Sui / Move audit checklist:
- Object ownership: transfer::transfer vs public_transfer chosen deliberately; no accidental publics
- Shared objects: invariants enforced per entry; concurrent mutations considered
- Capabilities scoped to specific object IDs, not global authority
- Witness pattern: one-time witnesses truly one-time; module init only-once guarantees
- Coin<T> / Balance<T>: split/join accounting, no zero-value edge cases
- Programmable transaction blocks: reachable entry combos won't chain into privilege escalation
- Package upgrades: UpgradeCap held by expected authority; policy not left permissive
`.trim(),
};
