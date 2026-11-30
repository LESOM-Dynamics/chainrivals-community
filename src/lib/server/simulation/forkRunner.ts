import { CHAINS_BY_ID } from "@/adapters/registry";
import { ARC_CHAIN_IDS } from "@/adapters/evm/adapter";
import { isForkSimConfigured, resolveForkConfig } from "./config";
import { openForkSession } from "./forkClient";
import { HARNESSES } from "./harnesses";
import {
  FORK_DISCLAIMER,
  ForkSimInputSchema,
  type ForkSimInput,
  type ForkSimResult,
} from "./types";

export { isForkSimConfigured, resolveForkConfig };

export async function runForkSimulation(raw: unknown): Promise<ForkSimResult> {
  const parsed = ForkSimInputSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      outcome: "error",
      capability: "review-only",
      vectorId: String((raw as any)?.vectorId || "unknown"),
      address: String((raw as any)?.address || ""),
      chainId: String((raw as any)?.chainId || ""),
      backend: "none",
      forkBlock: null,
      balanceDeltas: [],
      gasUsed: null,
      callTrace: [],
      txsSimulated: 0,
      notes: [],
      disclaimer: FORK_DISCLAIMER,
      error: parsed.error.issues.map((i) => i.message).join("; ") || "Invalid simulation input.",
    };
  }

  const input: ForkSimInput = parsed.data;
  if (!input.authorized) {
    return errorResult(input, "Authorization required. Confirm you are allowed to test this contract.");
  }

  const chain = CHAINS_BY_ID[input.chainId];
  if (!chain || chain.ecosystem !== "evm") {
    return errorResult(input, "Fork simulation is EVM-only in v1. Run the evidence review for this chain.");
  }

  if (!isForkSimConfigured()) {
    return {
      ...errorResult(
        input,
        "Fork simulation is not configured. Set TENDERLY_ACCESS_KEY + TENDERLY_ACCOUNT_SLUG + TENDERLY_PROJECT_SLUG, or EVM_FORK_RPC_URL.",
      ),
      capability: "review-only",
    };
  }

  const harness = HARNESSES[input.vectorId];
  if (!harness) {
    return errorResult(input, `No harness registered for vector "${input.vectorId}".`);
  }

  try {
    const session = await openForkSession(input.chainId);
    const result = await harness(session, input);
    if (ARC_CHAIN_IDS.has(input.chainId)) {
      result.notes = [...result.notes, ARC_FORK_NOTE];
    }
    return result;
  } catch (e: any) {
    return errorResult(input, e?.message || "Fork simulation failed.");
  }
}

// Arc enforces its USDC blocklist, value-transfer rules and PREVRANDAO=0 in the node; generic forks don't.
const ARC_FORK_NOTE =
  "Arc: generic forks (Anvil, Tenderly) run Ethereum semantics and miss Arc's USDC blocklist, value-transfer reverts and PREVRANDAO=0. Confirm results on an arc-anvil fork (Arc Foundry) or Arc Testnet.";

function errorResult(input: Partial<ForkSimInput>, error: string): ForkSimResult {
  return {
    ok: false,
    outcome: "error",
    capability: "review-only",
    vectorId: input.vectorId || "unknown",
    address: input.address || "",
    chainId: input.chainId || "",
    hypothesisId: input.hypothesisId,
    backend: resolveForkConfig().backend,
    forkBlock: null,
    balanceDeltas: [],
    gasUsed: null,
    callTrace: [],
    txsSimulated: 0,
    notes: [],
    disclaimer: FORK_DISCLAIMER,
    error,
  };
}
