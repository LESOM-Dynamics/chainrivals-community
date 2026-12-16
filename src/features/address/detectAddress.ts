import { detectAddressAcrossAdapters, type DetectionResult } from "@/adapters/registry";
import { ADAPTERS } from "@/adapters/registry";
import type { EcosystemId } from "@/adapters/types";

export interface AddressDetectionResult {
  isValid: boolean;
  normalized: string;
  /** Legacy field — first matched ecosystem's chains */
  networkCandidates: string[];
  /** Chain IDs where address was detected */
  detectedChainIds: string[];
  type: "wallet" | "contract" | "unknown";
  feedback: string;
  /** Ecosystems whose address format matched */
  matchedEcosystems: EcosystemId[];
  /** Ecosystem the detection resolved to (first match if multiple) */
  primaryEcosystem: EcosystemId | null;
  raw: DetectionResult;
}

export async function detectAddress(
  address: string,
  _defaultRpcUrl?: string
): Promise<AddressDetectionResult> {
  const raw = await detectAddressAcrossAdapters(address);
  const trimmed = address.trim();

  if (!raw.isValid) {
    return {
      isValid: false,
      normalized: trimmed,
      networkCandidates: ADAPTERS.flatMap((a) => a.chains.map((c) => c.name)),
      detectedChainIds: [],
      type: "unknown",
      feedback: raw.hint ?? "Invalid address for all supported ecosystems.",
      matchedEcosystems: [],
      primaryEcosystem: null,
      raw,
    };
  }

  const primary = raw.matchedEcosystems[0] ?? null;
  const confirmed = raw.hits.filter((h) => h.type !== "unknown");
  const types = [...new Set((confirmed.length ? confirmed : raw.hits).map((h) => h.type))];

  let type: AddressDetectionResult["type"] = "unknown";
  if (types.length === 1) type = types[0];
  else if (types.includes("contract")) type = "contract";
  else if (types.includes("wallet")) type = "wallet";

  const primaryLabel = ADAPTERS.find((a) => a.ecosystem.id === primary)?.ecosystem.label;
  const hitChains = (confirmed.length ? confirmed : raw.hits).map((h) => h.chainName).slice(0, 6);

  // Ecosystems actually confirmed by on-chain activity settle an ambiguous format; and a 20-byte
  // 0x address is an EVM address (Aptos and Sui addresses are 32 bytes, padded when shortened).
  const confirmedEcosystems = [...new Set(confirmed.map((h) => ADAPTERS.find((a) => a.chains.some((c) => String(c.id) === String(h.chainId)))?.ecosystem.id).filter(Boolean))];
  const evmShaped = /^0x[0-9a-fA-F]{40}$/.test(trimmed) && raw.matchedEcosystems.includes("evm" as never);
  const ambiguous = raw.matchedEcosystems.length > 1 && confirmedEcosystems.length !== 1 && !evmShaped;
  const labels = raw.matchedEcosystems.map((id) => ADAPTERS.find((a) => a.ecosystem.id === id)?.ecosystem.label ?? id);
  const settled = evmShaped ? "evm" : confirmedEcosystems.length === 1 ? confirmedEcosystems[0] : primary;
  const settledLabel = ADAPTERS.find((a) => a.ecosystem.id === settled)?.ecosystem.label ?? primaryLabel;

  let feedback: string;
  if (ambiguous) {
    feedback = `This address format is used on ${labels.join(", ")}. Pick the network above to check the right one.`;
  } else if (hitChains.length === 0) {
    feedback = `Valid ${settledLabel ?? ""} address. No on-chain activity detected on probed chains.`;
  } else if (type !== "unknown") {
    feedback = `Detected ${type} on ${hitChains.join(", ")} (${settledLabel}).`;
  } else {
    feedback = `Valid ${settledLabel ?? ""} address on ${hitChains.join(", ")}.`;
  }

  return {
    isValid: true,
    normalized: raw.normalized,
    networkCandidates: ADAPTERS.flatMap((a) => a.chains.map((c) => c.name)),
    detectedChainIds: (confirmed.length ? confirmed : raw.hits).map((h) => h.chainId),
    type,
    feedback,
    matchedEcosystems: raw.matchedEcosystems,
    primaryEcosystem: primary,
    raw,
  };
}
