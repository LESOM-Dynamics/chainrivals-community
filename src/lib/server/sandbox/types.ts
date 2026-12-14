/**
 * Sandbox abstraction: short-lived, isolated compute for running untrusted code
 * (AI-written PoCs, fuzzers, exploit replays) away from the ChainRivals server.
 *
 * Every provider (Vercel Sandbox, E2B, Daytona, Docker Sandboxes, ChainRivals Runner on Railway or
 * self-hosted, Locci, Dock, ChainRivals Compute) implements the same contract so features never depend on a vendor.
 */

export type SandboxProviderId =
  | "vercel_sandbox"
  | "e2b"
  | "daytona"
  /** Docker Cloud Sandboxes: one microVM per sandbox on Docker-managed infrastructure. */
  | "docker_sandboxes"
  | "chainrivals_runner"
  | "railway_runner"
  | "locci"
  | "locci_self_hosted"
  /** Experimental, Community self-hosters only. */
  | "dock"
  /** ChainRivals Compute: a VM on a machine the org paired (desktop, own server or hosted pool). */
  | "chainrivals_compute";

/**
 * Outbound network policy.
 * - deny-all:   no egress at all
 * - allowlist:  only these hostnames (exact or "*.example.com")
 * - allow-all:  unrestricted (setup only, never while untrusted code runs if avoidable)
 */
export type EgressPolicy =
  | { mode: "deny-all" }
  | { mode: "allowlist"; domains: string[] }
  | { mode: "allow-all" };

/** How well a provider can enforce egress. Reported with every run. */
export type EgressEnforcement =
  /** Policy can be tightened after setup (strongest: setup with downloads, run locked down). */
  | "dynamic"
  /** Policy fixed at creation (setup + run share one allowlist). */
  | "static"
  /** Provider cannot restrict egress; isolation relies on where the runner is deployed. */
  | "none";

export interface SandboxSpec {
  /** Hard wall-clock lifetime for the sandbox. */
  timeoutMs: number;
  vcpus?: number;
  env?: Record<string, string>;
  /** Initial egress policy (used for setup downloads). */
  egress: EgressPolicy;
  labels?: Record<string, string>;
  /**
   * Customer scope for warm-sandbox pooling (org or user id). Providers that keep
   * long-lived machines (Locci) reuse one machine per pool key and give every run
   * its own directory. Never shared across keys. Ignored by other providers.
   */
  poolKey?: string;
}

export interface ExecOptions {
  /** Relative to the session workdir unless absolute. */
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
}

export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut?: boolean;
}

export interface SandboxFile {
  /** Relative to the session workdir. */
  path: string;
  content: string;
  mode?: number;
}

export interface SandboxSession {
  id: string;
  providerId: SandboxProviderId;
  /** Absolute path all relative paths resolve against. */
  workdir: string;
  egressEnforcement: EgressEnforcement;
  /** True when this run reuses a warm, pooled machine (toolchain already installed). */
  reused?: boolean;
  /**
   * Directory that survives across runs in the same pool (toolchain caches).
   * Only set by pooling providers.
   */
  cacheDir?: string;
  /** Provider-specific explanation of egress, reported when egress is not enforced. */
  egressNote?: string;
  writeFiles(files: SandboxFile[]): Promise<void>;
  exec(command: string, opts?: ExecOptions): Promise<ExecResult>;
  /** Tighten (or change) egress mid-session. Only when egressEnforcement === "dynamic". */
  setEgress?(policy: EgressPolicy): Promise<void>;
  destroy(): Promise<void>;
}

export interface SandboxProvider {
  id: SandboxProviderId;
  name: string;
  egressEnforcement: EgressEnforcement;
  /**
   * The sandbox runs on third-party infrastructure with open egress, so it must
   * only ever get the read-only RPC relay URL, never a direct (keyed) RPC URL.
   */
  requiresRelay?: boolean;
  /**
   * egressEnforcement above is only a floor: each session reports what it actually enforces
   * (e.g. the ChainRivals Runner with RUNNER_EGRESS_MODE=iptables). Callers that gate on
   * egress must check the session after create, not only the provider.
   */
  egressDecidedAtCreate?: boolean;
  create(spec: SandboxSpec): Promise<SandboxSession>;
}

/** Hard cap on captured output per stream, to keep responses and DB rows bounded. */
export const MAX_OUTPUT_BYTES = 2_000_000;

export function capOutput(text: string, max = MAX_OUTPUT_BYTES): string {
  if (!text) return "";
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n…[truncated ${text.length - max} bytes]`;
}
