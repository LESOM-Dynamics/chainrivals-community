import { z } from "zod";
import { EVM_FORK_VECTOR_IDS } from "@/lib/simulation/vectorFocus";

export const ForkSimInputSchema = z.object({
  address: z.string().regex(/^0x[a-fA-F0-9]{40}$/, "EVM address required"),
  chainId: z.string().min(1),
  vectorId: z.enum(EVM_FORK_VECTOR_IDS),
  params: z.record(z.string()).default({}),
  hypothesisId: z.string().optional(),
  authorized: z.literal(true),
});
export type ForkSimInput = z.infer<typeof ForkSimInputSchema>;

export type SimOutcome = "vulnerable" | "not_reproduced" | "inconclusive" | "error";
export type SimCapability = "full" | "probe" | "review-only";
export type ForkBackend = "tenderly" | "fork-rpc" | "none";

export interface BalanceDelta {
  address: string;
  label?: string;
  before: string;
  after: string;
  delta: string;
}

export interface ForkSimResult {
  ok: boolean;
  outcome: SimOutcome;
  capability: SimCapability;
  vectorId: string;
  address: string;
  chainId: string;
  hypothesisId?: string;
  backend: ForkBackend;
  forkBlock: string | null;
  balanceDeltas: BalanceDelta[];
  gasUsed: string | null;
  callTrace: string[];
  txsSimulated: number;
  notes: string[];
  disclaimer: string;
  error?: string;
}

export const FORK_DISCLAIMER =
  "Fork only — transactions ran on a disposable state copy. This is not a confirmed live exploit and must not be broadcast to mainnet.";

export interface SimulatedCall {
  from: `0x${string}`;
  to: `0x${string}`;
  data?: `0x${string}`;
  value?: bigint;
  gas?: bigint;
}

export interface CallResult {
  success: boolean;
  returnData: `0x${string}`;
  gasUsed?: bigint;
  error?: string;
}
