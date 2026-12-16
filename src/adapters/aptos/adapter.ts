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

const APTOS_ADDR = /^0x[a-fA-F0-9]{1,64}$/;

export const APTOS_META: EcosystemMeta = {
  id: "aptos",
  label: "Aptos",
  language: "Move",
  syntax: "rust", // fallback highlight
  icon: "△",
  color: "#00D2FF",
  description: "Aptos network with Move modules. Addresses are hex up to 64 chars.",
};

export const APTOS_CHAINS: Chain[] = [
  { id: "aptos:mainnet", ecosystem: "aptos", name: "Aptos Mainnet", short: "APT", color: "#00D2FF", rpcUrl: "https://fullnode.mainnet.aptoslabs.com/v1", nativeSymbol: "APT" },
  { id: "aptos:testnet", ecosystem: "aptos", name: "Aptos Testnet", short: "APT-T", color: "#00D2FF", rpcUrl: "https://fullnode.testnet.aptoslabs.com/v1", nativeSymbol: "APT", isTestnet: true },
];

const APTOS_VECTORS: AttackVector[] = [
  { id: "capability_leak", name: "Capability Leak", icon: "🗝️", color: "#ef4444",
    desc: "A capability struct is exposed via a public accessor, letting arbitrary callers mint/burn/authorize.",
    params: [{ key: "module", label: "Module", placeholder: "0x…::coin" }, { key: "cap", label: "Capability", placeholder: "MintCapability" }],
    techNote: "Requires: capability returned by value from a public function." },
  { id: "public_entry_gap", name: "Unrestricted public entry", icon: "🚪", color: "#eab308",
    desc: "A public entry function performs privileged actions without checking signer identity.",
    params: [{ key: "entry", label: "Entry function", placeholder: "e.g. admin_update" }],
    techNote: "Requires: missing signer::address_of check against expected admin." },
  { id: "resource_ability", name: "Resource ability misuse", icon: "🧱", color: "#fb923c",
    desc: "A resource is given store/drop unnecessarily, enabling duplication or accidental destruction.",
    params: [{ key: "resource", label: "Resource", placeholder: "e.g. VaultShare" }],
    techNote: "Requires: over-broad ability set on value-type resources." },
];

async function explorer(body: Record<string, unknown>) {
  const response = await fetch("/api/explorer", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.error) throw new Error(data?.error ?? "Aptos explorer request failed");
  return data;
}

export const aptosAdapter: ChainAdapter = {
  ecosystem: APTOS_META,
  chains: APTOS_CHAINS,

  validateAddress(address): AddressValidation {
    const normalized = address.trim();
    if (!APTOS_ADDR.test(normalized)) {
      return { ok: false, normalized, hint: "Aptos addresses are 0x + up to 64 hex chars." };
    }
    return { ok: true, normalized };
  },

  async classify(address, chainId): Promise<AddressType> {
    const chain = APTOS_CHAINS.find((c) => c.id === chainId);
    if (!chain?.rpcUrl) return "unknown";
    try {
      const res = await fetch(`${chain.rpcUrl}/accounts/${address}/modules`);
      if (!res.ok) return "wallet";
      const mods = await res.json();
      return Array.isArray(mods) && mods.length > 0 ? "contract" : "wallet";
    } catch {
      return "unknown";
    }
  },

  async fetchProgram(address, chainId): Promise<ProgramArtifact> {
    let lookupFailed = false;
    try {
      const d = await explorer({ ecosystem: "aptos", chain: chainId, op: "getModules", address });
      if (d?.ok) {
        return {
          ok: true,
          name: d.name || "Aptos Modules",
          source: d.source || "",
          compiler: d.compiler || "move",
          proxy: false,
          impl: null,
          abi: d.abi ?? null,
          unavailableReason: d.source ? undefined : "Move bytecode found. Source is not on-chain.",
        };
      }
    } catch {
      lookupFailed = true;
    }
    return {
      lookupFailed,

      ok: false, name: "", source: "", compiler: "", proxy: false, impl: null,
      unavailableReason: "Aptos fullnode returned no modules for this address.",
    };
  },

  async listRelatedPrograms(wallet, chainId): Promise<RelatedProgram[]> {
    const chain = APTOS_CHAINS.find((c) => c.id === chainId);
    if (!chain?.rpcUrl) return [];
    try {
      const response = await fetch(`${chain.rpcUrl}/accounts/${wallet}/modules`);
      const modules = await response.json();
      if (Array.isArray(modules) && modules.length > 0) {
        return [
          {
            address: wallet,
            chainId,
            relation: "self",
            confidence: "high",
            evidence: "Account publishes Move modules at this address.",
            scanEligible: true,
          },
        ];
      }
    } catch {
      // ignore
    }
    return [];
  },

  attackVectors: () => APTOS_VECTORS,

  explorerUrl(address, chainId) {
    const net = chainId === "aptos:testnet" ? "?network=testnet" : "?network=mainnet";
    return `https://explorer.aptoslabs.com/account/${address}${net}`;
  },

  walletConnectors: () => [
    { id: "petra", name: "Petra", installUrl: "https://petra.app" },
    { id: "martian", name: "Martian" },
    { id: "pontem", name: "Pontem" },
  ],

  auditRulePack: () => `
Aptos / Move audit checklist:
- Capabilities (MintCap, BurnCap, SignerCap): never returned by value or stored in public resources
- signer identity: every privileged entry checks signer::address_of(&s) == expected
- Abilities: resources use minimal { key } / { store } sets; avoid drop on value-bearing resources
- Global storage: move_to/borrow_global_mut targets checked; no wildcard borrows
- Coin<T> generics: type parameter cannot be substituted to bypass logic
- Aggregator overflow / underflow (0.8-style checked math via std::u64 helpers)
- Upgrade policy: package upgrade_policy set to expected (compat/immutable) — not arbitrary
`.trim(),
};
