import type { EgressEnforcement, SandboxProviderId } from "./types";

/**
 * Data classification for sandbox runs.
 *
 * - public:       everything in the run is already public (verified on-chain source,
 *                 deployed bytecode, transaction replays). Any provider may run it; providers
 *                 without egress control only get the read-only RPC relay.
 * - confidential: the run carries code or context that isn't public (custom harness source,
 *                 unpublished contracts, Investigator case material). Leaking it could let
 *                 someone exploit a contract before it is fixed, and the code under test can
 *                 steer an AI-written PoC (prompt injection) into sending it out. So it only
 *                 runs where outbound traffic is blocked or limited, and fails closed otherwise.
 *
 * Callers can raise a run to confidential, never lower it.
 */
export type DataClass = "public" | "confidential";

export interface DataClassDecision {
  dataClass: DataClass;
  reason: string;
}

export function classifyRun(input: {
  // Optional in the type only: the repo builds with strict off, where z.infer marks every
  // FoundryRunInput field optional. Callers pass parsed input, so both are always set.
  template?: string;
  moduleId?: string;
  dataClass?: DataClass;
}): DataClassDecision {
  if (input.template === "custom") return { dataClass: "confidential", reason: "custom harness source is not public" };
  if (input.moduleId === "investigator") return { dataClass: "confidential", reason: "Investigator case material" };
  if (input.dataClass === "confidential") return { dataClass: "confidential", reason: "marked confidential by the user" };
  if ((process.env.SANDBOX_DATA_CLASS_DEFAULT || "").trim().toLowerCase() === "confidential") {
    return { dataClass: "confidential", reason: "SANDBOX_DATA_CLASS_DEFAULT=confidential" };
  }
  return { dataClass: "public", reason: "built-in template against public on-chain data" };
}

/**
 * Self-hosted providers whose host an operator can firewall themselves. Third-party
 * clouds (Locci Cloud, Railway, …) can't be attested: the operator doesn't control them.
 */
export const ATTESTABLE_PROVIDERS: ReadonlySet<SandboxProviderId> = new Set(["locci_self_hosted", "chainrivals_runner", "dock"]);

/**
 * Providers listed in SANDBOX_EGRESS_ATTESTED: the operator vouches that the host blocks
 * outbound traffic except the RPC relay (e.g. a default-deny firewall). Only self-hosted
 * providers count; anything else in the list is ignored.
 */
export function attestedProviders(): Set<SandboxProviderId> {
  const raw = (process.env.SANDBOX_EGRESS_ATTESTED || "").split(",").map((s) => s.trim()).filter(Boolean);
  return new Set(raw.filter((id): id is SandboxProviderId => ATTESTABLE_PROVIDERS.has(id as SandboxProviderId)));
}

/** Whether a sandbox with this egress control may run data of this class. */
export function mayRun(dataClass: DataClass, providerId: SandboxProviderId, egress: EgressEnforcement): { ok: boolean; attested: boolean } {
  if (dataClass === "public" || egress !== "none") return { ok: true, attested: false };
  const attested = attestedProviders().has(providerId);
  return { ok: attested, attested };
}

export const CONFIDENTIAL_PROVIDERS_HINT =
  "E2B, Vercel Sandbox, Daytona, Docker Sandboxes, or a ChainRivals Runner with RUNNER_EGRESS_MODE=iptables. Self-hosters who firewall the host can list it in SANDBOX_EGRESS_ATTESTED (locci_self_hosted, chainrivals_runner, dock).";
