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

  let feedback: string;
  if (raw.matchedEcosystems.length > 1) {
    feedback = `Ambiguous format — matches ${raw.matchedEcosystems.join(", ")}. Showing candidates.`;
  } else if (hitChains.length === 0) {
    feedback = `Valid ${primaryLabel ?? ""} address. No on-chain activity detected on probed chains.`;
  } else if (type !== "unknown") {
    feedback = `Detected ${type} on ${hitChains.join(", ")} (${primaryLabel}).`;
  } else {
    feedback = `Valid ${primaryLabel ?? ""} address on ${hitChains.join(", ")}.`;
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
