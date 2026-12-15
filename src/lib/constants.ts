/* ─── Chain definitions ───
 * NOTE: chains live in ecosystem adapters (src/adapters/*). This file re-exports
 * them via the registry so existing imports (`CHAINS`, `CHAINS_BY_ID`) keep
 * working. Add new chains inside the appropriate adapter, not here.
 */
export type { Chain } from "@/adapters/types";
import { ALL_CHAINS, CHAINS_BY_ID as REGISTRY_CHAINS_BY_ID } from "@/adapters/registry";
import type { Chain } from "@/adapters/types";
import { PLANS } from "@/lib/pricing";

export const CHAINS: Chain[] = ALL_CHAINS;
export const CHAINS_BY_ID = REGISTRY_CHAINS_BY_ID;
export const MAINNET_CHAINS = CHAINS.filter((c) => !c.isTestnet);
export const TESTNET_CHAINS = CHAINS.filter((c) => c.isTestnet);


/* ─── Severity metadata ─── */
export interface SevMeta {
  label: string;
  bg: string;
  bd: string;
  tx: string;
  dot: string;
  rank: number;
}

export const SEV_META: Record<string, SevMeta> = {
  critical: { label: "Critical", bg: "rgba(239,68,68,.12)",  bd: "rgba(239,68,68,.35)",  tx: "#fca5a5", dot: "#ef4444", rank: 0 },
  high:     { label: "High",     bg: "rgba(249,115,22,.12)", bd: "rgba(249,115,22,.35)", tx: "#fdba74", dot: "#f97316", rank: 1 },
  medium:   { label: "Medium",   bg: "rgba(234,179,8,.12)",  bd: "rgba(234,179,8,.35)",  tx: "#fde047", dot: "#eab308", rank: 2 },
  low:      { label: "Low",      bg: "rgba(74,222,128,.1)",  bd: "rgba(74,222,128,.3)",  tx: "#86efac", dot: "#4ade80", rank: 3 },
  info:     { label: "Info",     bg: "rgba(96,165,250,.1)",  bd: "rgba(96,165,250,.3)",  tx: "#93c5fd", dot: "#60a5fa", rank: 4 },
};

export const SEV_COLORS: Record<string, string> = {
  critical: "#ef4444",
  high: "#f97316",
  medium: "#eab308",
  low: "#4ade80",
};

/* ─── Exploit DB ─── */
export interface ExploitEntry {
  id: number;
  date: string;
  protocol: string;
  type: string;
  chain: string;
  loss: number;
  patched: boolean;
  tx: string;
  desc: string;
  source: string;
  tags: string[];
}

export const EXPLOIT_DB: ExploitEntry[] = [
  {id:1, date:"2024-11-18",protocol:"Radiant Capital",type:"Access Control",chain:"ARB",loss:53000000,patched:false,tx:"0x3a9f2e…c21e",desc:"Three Radiant developers had their hardware wallets compromised via sophisticated malware injected through Telegram. Attackers then signed malicious transactions through the Safe multisig, bypassing the 3/11 threshold and draining all supported lending markets across Arbitrum and BSC.",source:"Rekt News",tags:["multisig","social-engineering","hardware-wallet","lazarus"]},
  {id:2, date:"2024-09-26",protocol:"Penpie",type:"Reentrancy",chain:"ETH",loss:27300000,patched:true,tx:"0xb87c44…12fd",desc:"Attacker registered a malicious market in Penpie that allowed reentrancy during the pendleMarketDepositHelper callback. A flash loan inflated share prices of the fake market, and reentrancy was exploited during reward claiming to drain all reward pools before balances were updated.",source:"Immunefi",tags:["reentrancy","flash-loan","pendle","callback"]},
  {id:3, date:"2024-07-19",protocol:"LI.FI Protocol",type:"Arbitrary Call",chain:"ETH",loss:11600000,patched:true,tx:"0xca83ff…9a2b",desc:"A newly deployed GasZipFacet contained an uninitialized call target in depositToGasZip(). There was no validation of the call target address, allowing attackers to call arbitrary contracts with token approvals previously granted to LI.FI, draining 36 different wallets' approved tokens.",source:"Certik",tags:["arbitrary-call","approval-exploit","proxy","facet"]},
  {id:4, date:"2024-06-22",protocol:"UwU Lend",type:"Oracle Manipulation",chain:"ETH",loss:19300000,patched:false,tx:"0x77de82…551c",desc:"The protocol used a Curve Finance price oracle for sUSDe collateral valuation. An attacker used a $5M flash loan to manipulate the Curve pool's spot price, allowing them to borrow against artificially inflated collateral.",source:"PeckShield",tags:["oracle","flash-loan","curve","sUSDe","collateral"]},
  {id:5, date:"2024-05-31",protocol:"ALEX Lab Bridge",type:"Key Compromise",chain:"BTC",loss:4300000,patched:true,tx:"N/A",desc:"The private key controlling ALEX's XLink bridge on the Stacks/Bitcoin ecosystem was compromised through social engineering of a contractor. The attacker upgraded the bridge proxy contract to a malicious implementation and drained BTC reserves.",source:"Rekt News",tags:["bridge","key-compromise","stacks","proxy-upgrade"]},
  {id:6, date:"2024-04-09",protocol:"Gamma Strategies",type:"Flash Loan",chain:"ARB",loss:6400000,patched:true,tx:"0x9b2a77…8f30",desc:"Gamma's rebalance vaults had price deviation thresholds set too liberally. Attackers used flash loans to donate tokens directly to liquidity vaults, manipulating the share price by pushing the Uniswap V3 price out of range.",source:"BlockSec",tags:["flash-loan","price-manipulation","uniswap-v3","vault"]},
  {id:7, date:"2024-02-29",protocol:"Seneca Protocol",type:"Access Control",chain:"ETH",loss:6400000,patched:true,tx:"0xde8c33…10ab",desc:"A performOperations() function with no access modifier allowed any caller to execute arbitrary calls on behalf of users who had approved the Seneca contract.",source:"De.Fi Shield",tags:["access-control","approval-exploit","arbitrary-call"]},
  {id:8, date:"2024-01-17",protocol:"Wise Lending",type:"Oracle Manipulation",chain:"ETH",loss:460000,patched:true,tx:"0xf1c266…3309",desc:"Wise Lending used a custom LASA oracle that calculated asset prices using Curve LP token prices. The attacker manipulated an integrated Curve pool's spot price within a single transaction.",source:"PeckShield",tags:["oracle","curve","lp-token","twap"]},
  {id:9, date:"2023-11-22",protocol:"KyberSwap",type:"Integer Overflow",chain:"ETH",loss:46500000,patched:true,tx:"0xa91b99…77cd",desc:"An extremely sophisticated infinite-range exploit used a specially crafted swap to trigger an integer overflow in the tick calculation logic of KyberSwap's Elastic AMM.",source:"Rekt News",tags:["integer-overflow","amm","tick-math","concentrated-liquidity"]},
  {id:10,date:"2023-09-06",protocol:"Stake.com",type:"Key Compromise",chain:"ETH",loss:41300000,patched:true,tx:"0x2c44bb…8812",desc:"North Korea's Lazarus Group compromised hot wallet private keys for the Stake.com crypto gambling platform. $41.3M drained across Ethereum, Polygon, BNB Chain.",source:"Chainalysis",tags:["hot-wallet","lazarus","nation-state","multi-chain"]},
  {id:11,date:"2023-07-22",protocol:"Curve Finance",type:"Compiler Bug",chain:"ETH",loss:52000000,patched:true,tx:"0xb448f0…dd91",desc:"Multiple Curve pools using Vyper compiler versions 0.2.15 through 0.3.0 had broken reentrancy guards due to a compiler-level bug.",source:"Curve Official",tags:["reentrancy","compiler-bug","vyper","shared-impact"]},
  {id:12,date:"2023-03-13",protocol:"Euler Finance",type:"Logic Error",chain:"ETH",loss:197000000,patched:true,tx:"0xc310cf…4481",desc:"Euler's donateToReserves() function could be called on unbacked dTokens. An attacker borrowed assets, created artificially large debt positions, then donated dTokens to reserves.",source:"Euler Official",tags:["logic-error","flash-loan","bad-debt","returned"]},
  {id:13,date:"2023-01-12",protocol:"Midas Capital",type:"Oracle Manipulation",chain:"POL",loss:660000,patched:true,tx:"0x0f4c3f…22aa",desc:"Midas Capital's lending protocol used a vulnerable oracle to price Polygon stMATIC LP tokens. An attacker manipulated the underlying Curve pool's spot price.",source:"BlockSec",tags:["oracle","lp-token","read-only-reentrancy","curve"]},
  {id:14,date:"2022-11-01",protocol:"Deribit",type:"Key Compromise",chain:"ETH",loss:28000000,patched:true,tx:"N/A",desc:"Deribit's hot wallet was compromised, with $28M drained. The exchange covered losses from insurance fund reserves.",source:"OtterSec",tags:["hot-wallet","exchange","insurance-fund","covered"]},
  {id:15,date:"2022-10-07",protocol:"BNB Bridge",type:"Logic Error",chain:"BNB",loss:566000000,patched:true,tx:"N/A",desc:"The BSC Token Hub cross-chain bridge contained a flaw in the IAVL proof verification system. An attacker submitted forged Merkle proofs to claim 2M BNB.",source:"Chainalysis",tags:["bridge","merkle-proof","validation","chain-halt"]},
  {id:16,date:"2022-06-23",protocol:"Harmony Bridge",type:"Key Compromise",chain:"ETH",loss:100000000,patched:true,tx:"N/A",desc:"The Harmony Horizon bridge used a 2-of-5 multisig where 2 keys were compromised (attributed to Lazarus Group).",source:"Chainalysis",tags:["bridge","multisig","lazarus","2-of-5"]},
  {id:17,date:"2022-03-23",protocol:"Ronin Bridge",type:"Key Compromise",chain:"ETH",loss:624000000,patched:true,tx:"N/A",desc:"North Korea's Lazarus Group compromised 5 of 9 Ronin validator private keys through a fake job offer. The largest DeFi hack in history.",source:"Rekt News",tags:["bridge","validator","lazarus","social-engineering","largest"]},
  {id:18,date:"2021-08-10",protocol:"Poly Network",type:"Access Control",chain:"ETH",loss:611000000,patched:true,tx:"N/A",desc:"A keeper role cross-chain call in the EthCrossChainManager contract allowed an attacker to replace the contract's keeper address. All $611M was returned.",source:"Rekt News",tags:["access-control","cross-chain","returned","keeper"]},
  {id:19,date:"2021-05-19",protocol:"PancakeBunny",type:"Flash Loan",chain:"BNB",loss:45000000,patched:true,tx:"N/A",desc:"An attacker used a flash loan to massively inflate BNB/BUNNY price on PancakeSwap, triggering excessive BUNNY token minting.",source:"PeckShield",tags:["flash-loan","price-manipulation","token-inflation","dump"]},
  {id:20,date:"2020-04-18",protocol:"dForce (Lendf.Me)",type:"Reentrancy",chain:"ETH",loss:25000000,patched:true,tx:"N/A",desc:"dForce's Lendf.Me lending protocol used ERC-777 tokens (imBTC) as collateral. ERC-777 transfer hooks enabled reentrancy. Funds returned after negotiation.",source:"SlowMist",tags:["reentrancy","erc-777","hook","imbtc","returned"]},
];

export const EXPLOIT_TYPES = [...new Set(EXPLOIT_DB.map(e => e.type))];
export const INTEL_SOURCES = ["Rekt News","Immunefi","PeckShield","Chainalysis","BlockSec","Certik","SlowMist","De.Fi Shield","Dune Analytics","OtterSec"];

/* ─── Attack vectors for simulation ─── */
export interface AttackParam {
  key: string;
  label: string;
  placeholder: string;
}

export interface AttackVector {
  id: string;
  name: string;
  icon: string;
  color: string;
  desc: string;
  params: AttackParam[];
  techNote: string;
}

/** @deprecated Prefer adapter.attackVectors() — kept for legacy imports. */
export const ATTACK_VECTORS: AttackVector[] = [
  {id:"reentrancy",name:"Reentrancy",icon:"🔄",color:"#ef4444",desc:"Does a withdrawal send funds before it updates balances?",params:[{key:"targetFn",label:"Function to check",placeholder:"e.g. withdraw"}],techNote:"CEI pattern violation."},
  {id:"access_control",name:"Access control",icon:"🔓",color:"#eab308",desc:"Can an arbitrary address call owner/admin functions?",params:[{key:"targetFn",label:"Privileged function",placeholder:"e.g. setOwner"}],techNote:"Missing access modifiers."},
];

export const SIM_STEPS = [
  { label: "Looking up the contract", icon: "🔎" },
  { label: "Listing possible problems", icon: "🧠" },
  { label: "Second pass — dropping unsupported claims", icon: "⚖️" },
];

/* ─── Threat Monitor ─── */
export const ATTACK_TYPES = ["Flash Loan","Reentrancy","Oracle Manipulation","Rug Pull","Governance Attack","Price Manipulation","Sandwich MEV","Proxy Upgrade","Unlimited Approval","Suspicious Mint","Bridge Exploit","Liquidity Drain"];
export const PROTOCOLS = ["Uniswap","Aave","Compound","Curve","MakerDAO","Balancer","Lido","Frax","Convex","Yearn","GMX","dYdX","Synthetix","PancakeSwap","Pendle","EigenLayer","Blur","OpenSea","Arbitrum Bridge","Polygon Bridge"];
export const CHAIN_IDS_SHORT = ["ETH","BASE","ARB","POL","BNB","OP"];
export const SOURCES = ["Mempool Monitor","Block Watcher","Price Oracle","MEV Bot Tracker","Governance Watch","Bridge Monitor","Token Approvals"];

export const SCAN_STEPS_LIST = [
  "Resolving contract on-chain…",
  "Fetching verified source code…",
  "Parsing ABI & metadata…",
  "Running AI security analysis…",
  "Checking exploit database patterns…",
  "Computing risk score…",
  "Generating report…",
];

export type ProductModuleId = "watchtower" | "investigator";
export type NavScope = "platform" | ProductModuleId;

export interface NavItemDef {
  id: string;
  path: string;
  label: string;
  iconId: string;
  /** Where this item lives in the IA. Platform items are never nested under a module. */
  scope: NavScope;
}

export const NAV_ITEMS: NavItemDef[] = [
  // Platform-level (not part of any module)
  { id: "home", path: "/", label: "Check Contract", iconId: "Shield", scope: "platform" },
  { id: "briefs", path: "/briefs", label: "Signal", iconId: "Rss", scope: "platform" },
  { id: "history", path: "/history", label: "History", iconId: "History", scope: "platform" },
  { id: "leaderboard", path: "/leaderboard", label: "Leaderboard", iconId: "Trophy", scope: "platform" },
  { id: "connectors", path: "/connectors", label: "Connectors", iconId: "Puzzle", scope: "platform" },
  { id: "compute", path: "/compute", label: "Compute", iconId: "Cpu", scope: "platform" },
  // WatchTower module
  { id: "monitor", path: "/monitor", label: "Threat Monitor", iconId: "Radio", scope: "watchtower" },
  { id: "intel", path: "/intel", label: "Exploit Intel", iconId: "Search", scope: "watchtower" },
  { id: "simulation", path: "/simulation", label: "Security Lab", iconId: "FlaskConical", scope: "watchtower" },
  // Investigator module
  { id: "investigator", path: "/investigator", label: "Cases", iconId: "Briefcase", scope: "investigator" },
  { id: "investigator-entities", path: "/investigator/entities", label: "Entities", iconId: "Network", scope: "investigator" },
  { id: "investigator-interventions", path: "/investigator/interventions", label: "Interventions", iconId: "ShieldAlert", scope: "investigator" },
  { id: "investigator-reports", path: "/investigator/reports", label: "Reports", iconId: "FileText", scope: "investigator" },
  { id: "investigator-drills", path: "/investigator/drills", label: "Drills", iconId: "Timer", scope: "investigator" },
  { id: "investigator-team", path: "/investigator/team", label: "Team", iconId: "Users", scope: "investigator" },
];

export interface NavGroupDef {
  id: string;
  label: string;
  /** Item ids from NAV_ITEMS, in display order */
  itemIds: string[];
  /** When true, render in the sidebar footer (Platform) */
  footer?: boolean;
  /** When set, group is only shown when that module is active */
  module?: ProductModuleId;
}

/** Single source of truth for grouped navigation IA */
export const NAV_GROUPS: NavGroupDef[] = [
  { id: "platform-core", label: "Platform", itemIds: ["home", "briefs", "history", "leaderboard"] },
  {
    id: "watchtower",
    label: "WatchTower",
    module: "watchtower",
    itemIds: ["monitor", "intel", "simulation"],
  },
  {
    id: "investigator",
    label: "Investigator",
    module: "investigator",
    itemIds: ["investigator", "investigator-entities", "investigator-interventions", "investigator-reports", "investigator-drills", "investigator-team"],
  },
  { id: "platform-footer", label: "Integrations", itemIds: ["connectors", "compute"], footer: true },
];

export const PRODUCT_MODULES: Array<{
  id: ProductModuleId;
  label: string;
  description: string;
  defaultPath: string;
  /** "cloud" modules are closed-source and only bundled with ChainRivals Cloud (see src/lib/edition.ts). */
  availability: "community" | "cloud";
}> = [
  {
    id: "watchtower",
    label: "WatchTower",
    description: "Threat monitoring, exploit intel, and security lab",
    defaultPath: "/monitor",
    availability: "community",
  },
  {
    id: "investigator",
    label: "Investigator",
    description: "Incident response, fund tracing, and recovery",
    defaultPath: "/investigator",
    availability: "cloud",
  },
];

export function getNavItemById(id: string): NavItemDef | undefined {
  return NAV_ITEMS.find((item) => item.id === id);
}

export function getActiveNavItem(pathname: string): NavItemDef | undefined {
  const matches = NAV_ITEMS.filter((item) => navItemIsActive(pathname, item.path));
  if (matches.length === 0) return undefined;
  return matches.sort((a, b) => b.path.length - a.path.length)[0];
}

/** Infer active product module from the current path (platform paths leave prior module selection). */
export function getModuleForPath(pathname: string): ProductModuleId | null {
  const active = getActiveNavItem(pathname);
  if (active?.scope === "watchtower" || active?.scope === "investigator") return active.scope;
  if (pathname.startsWith("/investigator")) return "investigator";
  if (pathname.startsWith("/monitor") || pathname.startsWith("/intel") || pathname.startsWith("/simulation")) {
    return "watchtower";
  }
  return null;
}

/** Active matching for top-level and nested routes (e.g. /connectors?provider=…) */
export function navItemIsActive(pathname: string, itemPath: string): boolean {
  if (itemPath === "/") return pathname === "/";
  return pathname === itemPath || pathname.startsWith(`${itemPath}/`);
}

/* ─── Usage limits (per month) ─── */
// Derived from the plan catalog (src/lib/pricing.ts) so there is one source of truth.
export const USAGE_LIMITS = {
  free: PLANS.free.limits,
  pro: PLANS.pro.limits,
  protocol: PLANS.protocol.limits,
  enterprise: PLANS.enterprise.limits,
} as const;
