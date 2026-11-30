import type { ChainAdapter, Chain, EcosystemId, EcosystemMeta, AddressType } from "./types";
import { evmAdapter } from "./evm/adapter";
import { stellarAdapter } from "./stellar/adapter";
import { solanaAdapter } from "./solana/adapter";
import { aptosAdapter } from "./aptos/adapter";
import { suiAdapter } from "./sui/adapter";
import { cosmwasmAdapter } from "./cosmwasm/adapter";
import { nearAdapter } from "./near/adapter";

export const ADAPTERS: ChainAdapter[] = [
  evmAdapter,
  stellarAdapter,
  solanaAdapter,
  aptosAdapter,
  suiAdapter,
  cosmwasmAdapter,
  nearAdapter,
];

export const ECOSYSTEMS: EcosystemMeta[] = ADAPTERS.map((a) => a.ecosystem);

export const ADAPTERS_BY_ECOSYSTEM: Record<EcosystemId, ChainAdapter> = ADAPTERS.reduce(
  (acc, a) => ({ ...acc, [a.ecosystem.id]: a }),
  {} as Record<EcosystemId, ChainAdapter>
);

/** Flat chain list across all ecosystems */
export const ALL_CHAINS: Chain[] = ADAPTERS.flatMap((a) => a.chains);
export const CHAINS_BY_ID: Record<string, Chain> = Object.fromEntries(
  ALL_CHAINS.map((c) => [c.id, c])
);

export function getAdapter(ecosystem: EcosystemId): ChainAdapter {
  return ADAPTERS_BY_ECOSYSTEM[ecosystem];
}

export function getAdapterForChain(chainId: string): ChainAdapter | null {
  const chain = CHAINS_BY_ID[chainId];
  if (!chain) return null;
  return ADAPTERS_BY_ECOSYSTEM[chain.ecosystem] ?? null;
}

export interface DetectionHit {
  ecosystem: EcosystemId;
  ecosystemLabel: string;
  normalized: string;
  chainId: string;
  chainName: string;
  chainColor: string;
  type: AddressType;
}

export interface DetectionResult {
  isValid: boolean;
  normalized: string;
  hits: DetectionHit[];
  hint?: string;
  /** Ecosystems whose format matched (before classify probes) */
  matchedEcosystems: EcosystemId[];
}

/**
 * Fan-out address detection across every adapter. Format-check first, then
 * probe classify() on each adapter's chains in parallel.
 */
export async function detectAddressAcrossAdapters(address: string): Promise<DetectionResult> {
  const trimmed = address.trim();
  if (!trimmed) {
    return { isValid: false, normalized: trimmed, hits: [], matchedEcosystems: [] };
  }

  const matches = ADAPTERS
    .map((a) => ({ adapter: a, v: a.validateAddress(trimmed) }))
    .filter((m) => m.v.ok);

  if (matches.length === 0) {
    // Report the most helpful hint (from the first adapter's rejection)
    const first = ADAPTERS[0].validateAddress(trimmed);
    return {
      isValid: false,
      normalized: trimmed,
      hits: [],
      hint: first.hint ?? "Address does not match any supported ecosystem format.",
      matchedEcosystems: [],
    };
  }

  const probes = matches.flatMap((m) =>
    m.adapter.chains.map(async (chain) => {
      const type = await m.adapter.classify(m.v.normalized, chain.id);
      return {
        ecosystem: m.adapter.ecosystem.id,
        ecosystemLabel: m.adapter.ecosystem.label,
        normalized: m.v.normalized,
        chainId: chain.id,
        chainName: chain.short ?? chain.name,
        chainColor: chain.color,
        type,
      } satisfies DetectionHit;
    })
  );

  const settled = await Promise.all(probes);
  // Prefer confirmed contract/wallet hits; keep unknowns only if nothing better
  const confirmed = settled.filter((h) => h.type !== "unknown");
  const hits = confirmed.length > 0 ? confirmed : settled;

  return {
    isValid: true,
    normalized: matches[0].v.normalized,
    hits,
    matchedEcosystems: matches.map((m) => m.adapter.ecosystem.id),
  };
}
