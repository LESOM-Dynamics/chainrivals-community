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

const EVM_ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

export const EVM_META: EcosystemMeta = {
  id: "evm",
  label: "EVM",
  language: "Solidity / Vyper",
  syntax: "solidity",
  icon: "Ξ",
  color: "#627EEA",
  description:
    "Ethereum Virtual Machine chains. Verified source via Etherscan-family explorers.",
};

export const EVM_CHAINS: Chain[] = [
  { id: "1", ecosystem: "evm", name: "Ethereum", short: "ETH", color: "#627EEA", api: "https://api.etherscan.io/api", rpcUrl: "https://ethereum-rpc.publicnode.com", nativeSymbol: "ETH", isTestnet: false },
  { id: "8453", ecosystem: "evm", name: "Base", short: "BASE", color: "#0052FF", api: "https://api.basescan.org/api", rpcUrl: "https://mainnet.base.org", nativeSymbol: "ETH", isTestnet: false },
  { id: "42161", ecosystem: "evm", name: "Arbitrum", short: "ARB", color: "#28A0F0", api: "https://api.arbiscan.io/api", rpcUrl: "https://arb1.arbitrum.io/rpc", nativeSymbol: "ETH", isTestnet: false },
  { id: "137", ecosystem: "evm", name: "Polygon", short: "POL", color: "#8247E5", api: "https://api.polygonscan.com/api", rpcUrl: "https://polygon-bor-rpc.publicnode.com", nativeSymbol: "MATIC", isTestnet: false },
  { id: "56", ecosystem: "evm", name: "BNB Chain", short: "BNB", color: "#F0B90B", api: "https://api.bscscan.com/api", rpcUrl: "https://bsc-dataseed1.binance.org", nativeSymbol: "BNB", isTestnet: false },
  { id: "10", ecosystem: "evm", name: "Optimism", short: "OP", color: "#FF0420", api: "https://api-optimistic.etherscan.io/api", rpcUrl: "https://mainnet.optimism.io", nativeSymbol: "ETH", isTestnet: false },
  { id: "43114", ecosystem: "evm", name: "Avalanche", short: "AVAX", color: "#E84142", api: "https://api.snowtrace.io/api", rpcUrl: "https://api.avax.network/ext/bc/C/rpc", nativeSymbol: "AVAX", isTestnet: false },
  // Arc (Circle): USDC is the native gas token (18 decimals at the native layer).
  { id: "5042", ecosystem: "evm", name: "Arc", short: "ARC", color: "#2775CA", rpcUrl: "https://rpc.mainnet.arc.io", nativeSymbol: "USDC", isTestnet: false },
  { id: "11155111", ecosystem: "evm", name: "Sepolia", short: "Sepolia", color: "#8B5CF6", rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com", nativeSymbol: "ETH", isTestnet: true },
  { id: "80002", ecosystem: "evm", name: "Polygon Amoy", short: "Amoy", color: "#8247E5", rpcUrl: "https://polygon-amoy-bor-rpc.publicnode.com", nativeSymbol: "MATIC", isTestnet: true },
  { id: "84532", ecosystem: "evm", name: "Base Sepolia", short: "Base Sep", color: "#0052FF", rpcUrl: "https://sepolia.base.org", nativeSymbol: "ETH", isTestnet: true },
  { id: "421614", ecosystem: "evm", name: "Arbitrum Sepolia", short: "Arb Sep", color: "#28A0F0", rpcUrl: "https://sepolia-rollup.arbitrum.io/rpc", nativeSymbol: "ETH", isTestnet: true },
  { id: "11155420", ecosystem: "evm", name: "OP Sepolia", short: "OP Sep", color: "#FF0420", rpcUrl: "https://sepolia.optimism.io", nativeSymbol: "ETH", isTestnet: true },
  { id: "5042002", ecosystem: "evm", name: "Arc Testnet", short: "Arc Test", color: "#2775CA", rpcUrl: "https://rpc.testnet.arc.io", nativeSymbol: "USDC", isTestnet: true },
];

export const ARC_CHAIN_IDS = new Set(["5042", "5042002"]);

// Arc departs from Ethereum (Osaka) in ways that change audit conclusions.
// Source: https://docs.arc.io/arc/references/evm-differences
const ARC_RULE_PACK = `
Arc-specific checks (this contract is on Arc, Circle's L1 — not Ethereum):
- Native token is USDC, not ETH: native/msg.value uses 18 decimals, while the ERC-20 interface at 0x3600000000000000000000000000000000000000 uses 6 decimals over the SAME balance. Flag any math mixing msg.value/address.balance with USDC.balanceOf() (off by 1e12), and pools that pair native USDC with ERC-20 USDC (same asset).
- USDC.approve only bounds transferFrom: native-value paths (call{value:}, selfdestruct) move the same USDC regardless of allowances. Native sweeps also move users' ERC-20 USDC.
- balanceOf truncates sub-1e-6 amounts; a zero balanceOf does not mean a zero native balance.
- Native value transfers revert for blocklisted senders/recipients (USDC blocklist enforced at runtime), for value sent to address(0), and for value sent to an account that self-destructed earlier in the same transaction. Push-payment/refund loops that assume native sends succeed can be bricked (DoS); prefer pull payments.
- SELFDESTRUCT (EIP-6780) moves the contract's USDC to the beneficiary and reverts if the beneficiary is itself, address(0), blocklisted, or already destroyed while a balance remains.
- PREVRANDAO always returns 0: any randomness from block.prevrandao/difficulty is fully predictable — critical for lotteries, shuffles, selection.
- block.timestamp is non-decreasing, not strictly increasing (consecutive blocks can share a timestamp; ~0.5s blocks). Flag logic assuming time advances every block or using block counts as time.
- Base fee is paid to block.coinbase, not burned; blob opcodes (BLOBHASH=0, BLOBBASEFEE=1) and the EIP-4788 beacon-roots contract are unavailable.
- Bridged/wrapped USDC (WUSDC, USDC.e) or treating the EIP-7528 0xEeee… sentinel as 0x3600… are design errors on Arc.
`.trim();

const EVM_RULE_PACK = `
EVM-specific audit checklist:
- Reentrancy (single-function + cross-function + read-only)
- CEI violations (state updates after external calls)
- Access control (missing onlyOwner / onlyRole, tx.origin abuse)
- Oracle manipulation (spot-price reads from AMMs, missing TWAP)
- Flash-loan attack surface (price-sensitive functions without TWAP)
- delegatecall misuse and unstructured-storage proxy collisions
- Unprotected initializers on upgradeable contracts (EIP-1967 slot)
- Integer overflow/underflow (unchecked blocks in Solidity ^0.8, or <0.8 without SafeMath)
- Front-running / MEV (commit-reveal absence, sandwichable swaps)
- Signature replay (missing nonces, chainId in EIP-712 domain)
- Centralization: unpausable admin keys, upgrade timelocks, EOA-owned proxies
- Gas griefing (unbounded loops, external calls in loops)
`.trim();

const EVM_ATTACK_VECTORS: AttackVector[] = [
  {id:"reentrancy",name:"Reentrancy",icon:"🔄",color:"#ef4444",desc:"Does a withdrawal send funds before it updates balances? Review first, then probe the path on a fork.",params:[{key:"targetFn",label:"Function to check",placeholder:"e.g. withdraw, redeem, exit"},{key:"attackAmount",label:"Probe amount (ETH, optional)",placeholder:"e.g. 0.1"}],techNote:"Look for ETH/token transfer before state update (CEI violation)."},
  {id:"flashloan",name:"Flash-loan / oracle risk",icon:"⚡",color:"#FF4500",desc:"Can a same-block price move from a flash loan change what this contract does?",params:[{key:"loanToken",label:"Loan token hint",placeholder:"e.g. WETH, USDC"},{key:"targetOracle",label:"Oracle or pool address",placeholder:"0x… pool / oracle"}],techNote:"Spot-price reads without TWAP are high priority."},
  {id:"access_control",name:"Access control",icon:"🔓",color:"#eab308",desc:"Can an arbitrary address call owner/admin functions? Review modifiers, then call them on a fork.",params:[{key:"targetFn",label:"Privileged function",placeholder:"e.g. setOwner, mint, pause"},{key:"callerAddr",label:"Caller to try (optional)",placeholder:"0x…"},{key:"calldata",label:"Calldata hex (optional)",placeholder:"0x…"}],techNote:"Missing onlyOwner / onlyRole or broken role logic."},
  {id:"governance",name:"Governance",icon:"🏛️",color:"#60a5fa",desc:"Can voting power be borrowed for one block to push a proposal?",params:[{key:"govToken",label:"Governance token",placeholder:"e.g. UNI"},{key:"proposalId",label:"Proposal id / calldata hint",placeholder:"e.g. 42"}],techNote:"Votes counted at execution without timelock are risky. Fork harness is review-guided."},
  {id:"integer_overflow",name:"Integer overflow",icon:"🔢",color:"#f97316",desc:"Do edge-case uint inputs wrap accounting?",params:[{key:"targetFn",label:"Arithmetic function",placeholder:"e.g. getAmountOut"},{key:"inputA",label:"Input A hint",placeholder:"max uint"},{key:"inputB",label:"Input B hint",placeholder:"1"}],techNote:"Solidity <0.8 without SafeMath, or unchecked blocks."},
  {id:"sandwich",name:"MEV sandwich surface",icon:"🥪",color:"#22c55e",desc:"Is this swap path exposed to front-run / back-run slippage?",params:[{key:"victimAmt",label:"Typical swap size",placeholder:"e.g. 100 ETH"},{key:"slippage",label:"Slippage tolerance",placeholder:"e.g. 1%"}],techNote:"Review / monitoring guidance; full sandwich bundles stay out of this API."},
  {id:"proxy_storage",name:"Proxy storage",icon:"💾",color:"#fb923c",desc:"Are proxy and implementation storage layouts colliding?",params:[{key:"proxyAddr",label:"Proxy (if different)",placeholder:"0x…"},{key:"implSlot",label:"Impl slot (optional)",placeholder:"EIP-1967 default"}],techNote:"Fork harness dumps EIP-1967 slots; collision writes stay in Foundry."},
  {id:"price_manipulation",name:"Price manipulation",icon:"📈",color:"#f472b6",desc:"Does an external protocol trust this pool's spot price?",params:[{key:"ammPool",label:"AMM pool address",placeholder:"0x…"},{key:"tradeAmt",label:"Trade size hint",placeholder:"e.g. 10000 ETH"}],techNote:"Same family as flash-loan oracle risk."},
];

async function etherscanProxy(body: Record<string, string>) {
  const response = await fetch("/api/explorer", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.error) {
    const message = data?.error ?? "Explorer request failed";
    const error = new Error(data?.hint ? `${message} ${data.hint}` : message) as Error & { code?: string };
    error.code = data?.code;
    throw error;
  }
  return data;
}

async function rpcCall(rpcUrl: string, method: string, params: unknown[]): Promise<unknown> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 4000);
  try {
    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: ctrl.signal,
    });
    const d = await res.json();
    return d.result;
  } finally {
    clearTimeout(t);
  }
}

export const evmAdapter: ChainAdapter = {
  ecosystem: EVM_META,
  chains: EVM_CHAINS,

  validateAddress(address): AddressValidation {
    const normalized = address.trim();
    if (!EVM_ADDRESS_REGEX.test(normalized)) {
      return { ok: false, normalized, hint: "EVM addresses are 0x + 40 hex chars." };
    }
    return { ok: true, normalized };
  },

  async classify(address, chainId): Promise<AddressType> {
    const chain = EVM_CHAINS.find((c) => c.id === chainId);
    if (!chain?.rpcUrl) return "unknown";
    try {
      const code = (await rpcCall(chain.rpcUrl, "eth_getCode", [address, "latest"])) as string;
      return code && code !== "0x" && code !== "0x0" ? "contract" : "wallet";
    } catch {
      return "unknown";
    }
  },

  async fetchProgram(address, chainId): Promise<ProgramArtifact> {
    let lookupError: (Error & { code?: string }) | null = null;
    try {
      const d = await etherscanProxy({
        chainid: chainId,
        module: "contract",
        action: "getsourcecode",
        address,
      });
      if (d.status === "1" && d.result?.[0] && !d.result[0].SourceCode) {
        // The explorer answered: this address has no verified source.
        const x = d.result[0];
        return {
          ok: false,
          name: x.ContractName || "",
          source: "",
          compiler: x.CompilerVersion || "",
          proxy: x.Proxy === "1",
          impl: x.Implementation || null,
          unavailableReason: "The contract's source code is not verified on the block explorer.",
        };
      }
      if (d.status === "1" && d.result?.[0]) {
        const x = d.result[0];
        return {
          ok: true,
          name: x.ContractName || "Unknown",
          source: x.SourceCode || "",
          compiler: x.CompilerVersion || "",
          proxy: x.Proxy === "1",
          impl: x.Implementation || null,
          abi: x.ABI && x.ABI !== "Contract source code not verified" ? x.ABI : null,
        };
      }
      lookupError = new Error(typeof d?.result === "string" ? d.result : "The block explorer did not return this contract.");
    } catch (error) {
      lookupError = error as Error & { code?: string };
    }
    return {
      ok: false,
      name: "",
      source: "",
      compiler: "",
      proxy: false,
      impl: null,
      lookupFailed: true,
      unavailableReason:
        lookupError?.code === "not_configured"
          ? "Block explorer access is not set up on this server."
          : "The block explorer could not be reached right now, so whether this contract's source is verified is unknown.",
    };
  },

  async listRelatedPrograms(wallet, chainId): Promise<RelatedProgram[]> {
    try {
      // Prefer the server discovery engine (deployed + capped interacted + proxy).
      const response = await fetch("/api/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: wallet, chainIds: [chainId], includeInteracted: true }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && Array.isArray(data?.contracts)) {
        return (data.contracts as RelatedProgram[]).filter((c) => c.chainId === chainId);
      }
    } catch {
      // fall through to creation-tx fallback
    }
    try {
      const d = await etherscanProxy({
        chainid: chainId,
        module: "account",
        action: "txlist",
        address: wallet,
        startblock: "0",
        endblock: "99999999",
        sort: "desc",
      });
      if (d.status === "1") {
        const addresses = [
          ...new Set(
            d.result
              .filter((t: any) => !t.to || t.to === "")
              .map((t: any) => t.contractAddress)
              .filter(Boolean),
          ),
        ].slice(0, 50) as string[];
        return asDeployedPrograms(
          addresses,
          chainId,
          "Contract-creation transaction (empty `to`, contractAddress set).",
        );
      }
    } catch {
      // ignore
    }
    return [];
  },

  attackVectors: () => EVM_ATTACK_VECTORS,

  explorerUrl(address, chainId) {
    const map: Record<string, string> = {
      "1": "https://etherscan.io",
      "8453": "https://basescan.org",
      "42161": "https://arbiscan.io",
      "137": "https://polygonscan.com",
      "56": "https://bscscan.com",
      "10": "https://optimistic.etherscan.io",
      "43114": "https://snowtrace.io",
      "11155111": "https://sepolia.etherscan.io",
      "84532": "https://sepolia.basescan.org",
      "421614": "https://sepolia.arbiscan.io",
      "80002": "https://amoy.polygonscan.com",
      "11155420": "https://sepolia-optimism.etherscan.io",
      "5042": "https://explorer.arc.io",
      "5042002": "https://explorer.testnet.arc.io",
    };
    return `${map[chainId] ?? "https://etherscan.io"}/address/${address}`;
  },

  walletConnectors: () => [
    { id: "metamask", name: "MetaMask", installUrl: "https://metamask.io" },
    { id: "walletconnect", name: "WalletConnect" },
    { id: "coinbase", name: "Coinbase Wallet" },
    { id: "rainbow", name: "Rainbow" },
  ],

  auditRulePack: (chainId) =>
    chainId && ARC_CHAIN_IDS.has(chainId) ? `${EVM_RULE_PACK}

${ARC_RULE_PACK}` : EVM_RULE_PACK,
};
