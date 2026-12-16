/**
 * Chain Adapter abstraction — the single seam every ecosystem plugs into.
 *
 * Downstream code (Scanner, SmartAddressInput, Sim Engine, History) MUST NOT
 * branch on chain id or ecosystem. It talks to `ChainAdapter` only.
 */

export type EcosystemId =
  | "evm"
  | "stellar"
  | "solana"
  | "aptos"
  | "sui"
  | "cosmwasm"
  | "near";

export interface EcosystemMeta {
  id: EcosystemId;
  label: string;         // "EVM", "Stellar", …
  language: string;      // "solidity", "rust", "move"
  syntax: string;        // syntax-highlighter language key
  icon: string;          // short emoji/letter for chip
  color: string;         // brand hex
  description: string;   // one-liner for empty states
}

export interface Chain {
  /** Stable id, unique across all ecosystems. e.g. "1", "stellar:mainnet", "solana:mainnet" */
  id: string;
  ecosystem: EcosystemId;
  name: string;
  short: string;
  color: string;
  /** Present for EVM; for others adapters use their own RPC config */
  api?: string;
  rpcUrl?: string;
  isTestnet?: boolean;
  /** e.g. "ETH", "XLM", "SOL" */
  nativeSymbol?: string;
}

export type AddressType = "wallet" | "contract" | "unknown";

export interface AddressValidation {
  ok: boolean;
  normalized: string;
  hint?: string;
}

export interface ProgramArtifact {
  ok: boolean;
  name: string;
  source: string;      // Solidity / Rust / Move source, or "" if unverified
  compiler: string;
  proxy: boolean;
  impl: string | null;
  /** Optional structured ABI/IDL as JSON string */
  abi?: string | null;
  /** UI hint when source is unavailable */
  unavailableReason?: string;
  /**
   * The explorer or node could not be asked (network error, rate limit, not configured). Then
   * nothing is known about the program's code or verification; it must not be reported or
   * scored as "unverified".
   */
  lookupFailed?: boolean;
}

/**
 * Relationship of a discovered program to the submitted wallet.
 * Never treat "interacted" as ownership or deployment.
 * "owns" requires an on-chain owner()/admin() match — never inferred from txs alone.
 */
export type ContractRelationKind =
  | "deployed"
  | "factory_created"
  | "owns"
  | "interacted"
  | "proxy_implementation"
  | "self";

export type RelationConfidence = "high" | "medium" | "low";

export interface RelatedProgram {
  address: string;
  chainId: string;
  relation: ContractRelationKind;
  confidence: RelationConfidence;
  /** Short provenance note for the UI (what on-chain evidence established this edge). */
  evidence: string;
  name?: string;
  verified?: boolean;
  proxy?: boolean;
  impl?: string | null;
  deployedAt?: string;
  /** Interaction frequency when relation is "interacted". */
  txCount?: number;
  /** Recursion hop depth from the seed wallet (0 = direct). */
  depth?: number;
  scanEligible: boolean;
  ineligibleReason?: string;
}

export interface ChainDiscoveryCoverage {
  chainId: string;
  chainName: string;
  status: "ok" | "partial" | "unavailable" | "skipped";
  note?: string;
  contractCount?: number;
}

export interface DiscoveryReport {
  wallet: string;
  /** Dominant classification across probed chains. */
  addressType: AddressType;
  contracts: RelatedProgram[];
  coverage: ChainDiscoveryCoverage[];
  limitations: string[];
}

/** Build RelatedProgram rows for simple deployer/indexer lists. */
export function asDeployedPrograms(
  addresses: string[],
  chainId: string,
  evidence: string,
  confidence: RelationConfidence = "high",
): RelatedProgram[] {
  return [...new Set(addresses.filter(Boolean))].map((address) => ({
    address,
    chainId,
    relation: "deployed" as const,
    confidence,
    evidence,
    scanEligible: true,
  }));
}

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

export interface WalletConnectorDescriptor {
  id: string;
  name: string;
  installUrl?: string;
}

export interface ChainAdapter {
  ecosystem: EcosystemMeta;
  chains: Chain[];
  validateAddress(address: string): AddressValidation;
  /** Best-effort classification; may return "unknown" without probing */
  classify(address: string, chainId: string): Promise<AddressType>;
  /** Fetch program bytecode/source. Must never throw — return ok:false. */
  fetchProgram(address: string, chainId: string): Promise<ProgramArtifact>;
  /**
   * Discover programs related to a wallet on one chain.
   * Must label relations accurately (deployed ≠ interacted ≠ owned).
   * May return [] when unsupported or data unavailable — never fabricate.
   */
  listRelatedPrograms(wallet: string, chainId: string): Promise<RelatedProgram[]>;
  attackVectors(): AttackVector[];
  explorerUrl(address: string, chainId: string): string;
  walletConnectors(): WalletConnectorDescriptor[];
  /**
   * System prompt fragment injected into the AI audit prompt. Contains the
   * VM-specific rule pack (what to look for on this ecosystem). Pass the chain id
   * to include chain-specific rules where a chain departs from its VM's baseline.
   */
  auditRulePack(chainId?: string): string;
}
