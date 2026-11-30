import {
  encodeFunctionData,
  keccak256,
  toBytes,
  type Address,
  type Hex,
  parseEther,
} from "viem";
import type { ForkSession } from "../forkClient";
import { ATTACKER, formatWei } from "../forkClient";
import type { ForkSimInput, ForkSimResult, SimCapability, SimOutcome } from "../types";
import { FORK_DISCLAIMER } from "../types";

type HarnessFn = (session: ForkSession, input: ForkSimInput) => Promise<ForkSimResult>;

function baseResult(
  session: ForkSession,
  input: ForkSimInput,
  partial: Partial<ForkSimResult> & { outcome: SimOutcome; capability: SimCapability },
): ForkSimResult {
  return {
    ok: partial.outcome !== "error",
    outcome: partial.outcome,
    capability: partial.capability,
    vectorId: input.vectorId,
    address: input.address,
    chainId: input.chainId,
    hypothesisId: input.hypothesisId,
    backend: session.backend,
    forkBlock: partial.forkBlock ?? null,
    balanceDeltas: partial.balanceDeltas ?? [],
    gasUsed: partial.gasUsed ?? null,
    callTrace: partial.callTrace ?? [],
    txsSimulated: partial.txsSimulated ?? 0,
    notes: partial.notes ?? [],
    disclaimer: FORK_DISCLAIMER,
    error: partial.error,
  };
}

function selector(signature: string): Hex {
  return keccak256(toBytes(signature)).slice(0, 10) as Hex;
}

function resolveTargetFn(params: Record<string, string>, fallbacks: string[]): string {
  const raw = (params.targetFn || params.method || "").trim();
  if (raw) return raw.includes("(") ? raw : `${raw}()`;
  return fallbacks[0];
}

const EIP1967_IMPL =
  "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc" as Hex;
const EIP1967_ADMIN =
  "0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103" as Hex;

export const reentrancyHarness: HarnessFn = async (session, input) => {
  const target = input.address as Address;
  const fn = resolveTargetFn(input.params, ["withdraw()", "redeem()", "exit()"]);
  const block = await session.getBlockNumber();
  await session.setBalance(ATTACKER, parseEther("100"));
  const beforeTarget = await session.getBalance(target);
  const beforeAttacker = await session.getBalance(ATTACKER);

  const data = (fn.includes("(")
    ? selector(fn)
    : selector(`${fn}()`)) as Hex;

  // Probe: call target withdraw from attacker. A successful transfer without auth
  // gates is a weak signal; we also try a second call to detect CEI-style drain.
  const first = await session.call({
    from: ATTACKER,
    to: target,
    data,
    value: BigInt(0),
  });
  const second = first.success
    ? await session.call({ from: ATTACKER, to: target, data, value: BigInt(0) })
    : null;

  const afterTarget = await session.getBalance(target);
  const afterAttacker = await session.getBalance(ATTACKER);
  const drained = beforeTarget > afterTarget && afterAttacker > beforeAttacker;
  const doubleSuccess = Boolean(first.success && second?.success);

  let outcome: SimOutcome = "not_reproduced";
  const notes: string[] = [
    `Probed ${fn} from ephemeral attacker ${ATTACKER}.`,
    first.success
      ? "First call succeeded (no immediate revert)."
      : `First call reverted: ${first.error || "unknown"}.`,
  ];
  if (second) {
    notes.push(
      second.success
        ? "Second consecutive call also succeeded — possible missing state update / reentrancy surface."
        : `Second call reverted: ${second.error || "unknown"}.`,
    );
  }
  if (drained || doubleSuccess) {
    outcome = drained ? "vulnerable" : "inconclusive";
    if (drained) notes.push("Observed native balance move from target toward attacker on the fork.");
  }
  if (!first.success && !second) {
    outcome = "not_reproduced";
    notes.push("Withdraw path reverted for the attacker; reentrancy not reproduced with current params.");
  }

  return baseResult(session, input, {
    outcome,
    capability: "probe",
    forkBlock: block ? String(block) : null,
    balanceDeltas: [
      {
        address: target,
        label: "target",
        before: formatWei(beforeTarget),
        after: formatWei(afterTarget),
        delta: formatWei(afterTarget - beforeTarget),
      },
      {
        address: ATTACKER,
        label: "attacker",
        before: formatWei(beforeAttacker),
        after: formatWei(afterAttacker),
        delta: formatWei(afterAttacker - beforeAttacker),
      },
    ],
    gasUsed: String((first.gasUsed || BigInt(0)) + (second?.gasUsed || BigInt(0))),
    callTrace: [
      `call ${target} ${fn} from ${ATTACKER} → ${first.success ? "ok" : "revert"}`,
      second ? `call ${target} ${fn} (2nd) → ${second.success ? "ok" : "revert"}` : null,
    ].filter(Boolean) as string[],
    txsSimulated: second ? 2 : 1,
    notes,
  });
};

export const accessControlHarness: HarnessFn = async (session, input) => {
  const target = input.address as Address;
  const fn = resolveTargetFn(input.params, ["setOwner(address)", "pause()", "mint(address,uint256)", "upgradeTo(address)"]);
  const caller = (input.params.callerAddr?.match(/^0x[a-fA-F0-9]{40}$/)
    ? input.params.callerAddr
    : ATTACKER) as Address;
  const block = await session.getBlockNumber();
  await session.setBalance(caller, parseEther("10"));

  let data: Hex = ZERO_DATA;
  const custom = input.params.calldata?.trim();
  if (custom && custom.startsWith("0x") && custom.length >= 10) {
    data = custom as Hex;
  } else if (fn.startsWith("setOwner") || fn.startsWith("upgradeTo")) {
    data = encodeFunctionData({
      abi: [{ type: "function", name: fn.split("(")[0], inputs: [{ type: "address" }], outputs: [] }],
      functionName: fn.split("(")[0],
      args: [caller],
    });
  } else if (fn.startsWith("mint")) {
    data = encodeFunctionData({
      abi: [
        {
          type: "function",
          name: "mint",
          inputs: [{ type: "address" }, { type: "uint256" }],
          outputs: [],
        },
      ],
      functionName: "mint",
      args: [caller, BigInt(1)],
    });
  } else {
    data = selector(fn.includes("(") ? fn : `${fn}()`);
  }

  const result = await session.call({ from: caller, to: target, data });
  const outcome: SimOutcome = result.success ? "vulnerable" : "not_reproduced";
  return baseResult(session, input, {
    outcome,
    capability: "full",
    forkBlock: block ? String(block) : null,
    gasUsed: result.gasUsed != null ? String(result.gasUsed) : null,
    callTrace: [`call ${target} ${fn} from ${caller} → ${result.success ? "ok" : "revert"}`],
    txsSimulated: 1,
    notes: [
      result.success
        ? `Privileged function ${fn} succeeded from arbitrary caller ${caller} on the fork — access control may be missing.`
        : `Privileged function ${fn} reverted for ${caller}: ${result.error || "revert"}. Bypass not reproduced.`,
    ],
  });
};

const ZERO_DATA = "0x" as Hex;

export const integerOverflowHarness: HarnessFn = async (session, input) => {
  const target = input.address as Address;
  const fnName = (input.params.targetFn || "getAmountOut").replace(/\(.*\)/, "");
  const block = await session.getBlockNumber();
  const max = (BigInt(1) << BigInt(256)) - BigInt(1);
  const inputA = BigInt(input.params.inputA?.replace(/\D/g, "") || String(max));
  const inputB = BigInt(input.params.inputB?.replace(/\D/g, "") || "1");

  let data: Hex;
  try {
    data = encodeFunctionData({
      abi: [
        {
          type: "function",
          name: fnName,
          stateMutability: "view",
          inputs: [{ type: "uint256" }, { type: "uint256" }],
          outputs: [{ type: "uint256" }],
        },
      ],
      functionName: fnName,
      args: [inputA, inputB],
    });
  } catch {
    data = selector(`${fnName}(uint256,uint256)`);
  }

  const result = await session.call({ from: ATTACKER, to: target, data });
  return baseResult(session, input, {
    outcome: result.success ? "inconclusive" : "not_reproduced",
    capability: "probe",
    forkBlock: block ? String(block) : null,
    gasUsed: result.gasUsed != null ? String(result.gasUsed) : null,
    callTrace: [`eth_call ${fnName}(max, ${inputB}) → ${result.success ? "ok" : "revert"}`],
    txsSimulated: 1,
    notes: [
      result.success
        ? `Edge-case call to ${fnName} returned without revert. Inspect return data manually; wraparound is not auto-proven.`
        : `Edge-case call reverted: ${result.error || "revert"}. Overflow path not reproduced with these inputs.`,
      "Prefer Foundry fuzzing for definitive arithmetic proofs.",
    ],
  });
};

export const proxyStorageHarness: HarnessFn = async (session, input) => {
  const proxy = (input.params.proxyAddr?.match(/^0x[a-fA-F0-9]{40}$/)
    ? input.params.proxyAddr
    : input.address) as Address;
  const block = await session.getBlockNumber();
  const implSlot = (input.params.implSlot?.startsWith("0x") ? input.params.implSlot : EIP1967_IMPL) as Hex;
  const impl = await session.getStorageAt(proxy, implSlot);
  const admin = await session.getStorageAt(proxy, EIP1967_ADMIN);
  const hasImpl = impl !== "0x" && impl !== "0x" + "0".repeat(64);

  return baseResult(session, input, {
    outcome: hasImpl ? "inconclusive" : "not_reproduced",
    capability: "probe",
    forkBlock: block ? String(block) : null,
    callTrace: [
      `getStorageAt(${proxy}, EIP-1967 impl) = ${impl}`,
      `getStorageAt(${proxy}, EIP-1967 admin) = ${admin}`,
    ],
    txsSimulated: 0,
    notes: [
      hasImpl
        ? "EIP-1967 implementation slot is populated. Collision writes are not auto-executed; continue in Foundry if unstructured storage is suspected."
        : "EIP-1967 implementation slot empty or unreadable on this fork backend — proxy layout unknown.",
      "This harness dumps slots only; it does not overwrite storage.",
    ],
  });
};

export const flashloanHarness: HarnessFn = async (session, input) => {
  const target = input.address as Address;
  const pool = (input.params.ammPool || input.params.targetOracle || "").trim();
  const block = await session.getBlockNumber();
  if (!pool.match(/^0x[a-fA-F0-9]{40}$/)) {
    return baseResult(session, input, {
      outcome: "inconclusive",
      capability: "review-only",
      forkBlock: block ? String(block) : null,
      notes: [
        "Flash-loan / price-manipulation harness needs an AMM pool or oracle address in params (ammPool / targetOracle).",
        "Complete the evidence review, then re-run with the pool address filled in.",
      ],
      txsSimulated: 0,
    });
  }

  // Probe: read getReserves / slot0 style interfaces to confirm pool is callable.
  const getReserves = selector("getReserves()");
  const slot0 = selector("slot0()");
  const r1 = await session.call({ from: ATTACKER, to: pool as Address, data: getReserves });
  const r2 = r1.success
    ? null
    : await session.call({ from: ATTACKER, to: pool as Address, data: slot0 });

  return baseResult(session, input, {
    outcome: "inconclusive",
    capability: "probe",
    forkBlock: block ? String(block) : null,
    callTrace: [
      `eth_call ${pool} getReserves() → ${r1.success ? "ok" : "revert"}`,
      r2 ? `eth_call ${pool} slot0() → ${r2.success ? "ok" : "revert"}` : null,
      `target under review: ${target}`,
    ].filter(Boolean) as string[],
    txsSimulated: r2 ? 2 : 1,
    notes: [
      "Pool interface probe completed. Full flash-loan → manipulate → repay bundles require a funded fork recipe and are staged as a follow-up harness.",
      r1.success || r2?.success
        ? "Pool responded to a standard AMM view — suitable candidate for a Foundry flash-loan PoC."
        : "Pool did not respond to getReserves/slot0; verify the address.",
    ],
  });
};

export const governanceHarness: HarnessFn = async (session, input) => {
  const block = await session.getBlockNumber();
  return baseResult(session, input, {
    outcome: "inconclusive",
    capability: "review-only",
    forkBlock: block ? String(block) : null,
    txsSimulated: 0,
    notes: [
      "Governance flash-vote simulation needs proposal-specific calldata and token whale impersonation.",
      "Use the evidence review's safe validations, then reproduce in Foundry with anvil_impersonateAccount on a whale.",
      `Target: ${input.address}; proposal hint: ${input.params.proposalId || "n/a"}`,
    ],
  });
};

export const sandwichHarness: HarnessFn = async (session, input) => {
  const block = await session.getBlockNumber();
  return baseResult(session, input, {
    outcome: "inconclusive",
    capability: "review-only",
    forkBlock: block ? String(block) : null,
    txsSimulated: 0,
    notes: [
      "MEV sandwich reproduction needs a pending victim tx and sequencer-ordered bundle — not available in this API path.",
      "Treat review findings as monitoring / slippage guidance rather than a fork pass/fail.",
      `Victim tx hint: ${input.params.victimTx || "n/a"}`,
    ],
  });
};

export const HARNESSES: Record<string, HarnessFn> = {
  reentrancy: reentrancyHarness,
  access_control: accessControlHarness,
  integer_overflow: integerOverflowHarness,
  proxy_storage: proxyStorageHarness,
  flashloan: flashloanHarness,
  price_manipulation: flashloanHarness,
  governance: governanceHarness,
  sandwich: sandwichHarness,
};
