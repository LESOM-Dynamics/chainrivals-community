/** Mirror of src/lib/server/compute/types.ts (the Cloud side). Keep the two in sync. */
export const PROTOCOL = 1;
export const VERSION = "0.1.0";

export type EgressEnforcement = "dynamic" | "static" | "none";
export type EgressPolicy = { mode: "deny-all" } | { mode: "allowlist"; domains: string[] } | { mode: "allow-all" };
export interface SandboxFile { path: string; content: string; mode?: number }
export interface SandboxSpec { timeoutMs: number; vcpus?: number; env?: Record<string, string>; egress: EgressPolicy; labels?: Record<string, string>; poolKey?: string }

export interface BackendInfo { id: string; available: boolean; isolation: "vm" | "gvisor" | "container" | "none"; egress?: EgressEnforcement; note?: string }

export interface CommandSpec {
  command: string;
  files?: SandboxFile[];
  env?: Record<string, string>;
  timeoutMs?: number;
  egress?: EgressPolicy;
  secretRefs?: string[];
  shareRefs?: string[];
  resultPolicy?: "full" | "summary";
  allowSecretHosts?: boolean;
}

export interface WireJob {
  id: string;
  kind: "session" | "command" | "watch";
  name: string | null;
  module: string | null;
  spec: CommandSpec | { sandbox: SandboxSpec };
  requiresApproval: boolean;
  /** Where the approval may happen (Cloud approval policies): on this machine, in ChainRivals, or either. */
  approvalMode?: "machine" | "cloud" | "either";
  intervalSeconds: number | null;
  createdVia: string;
}
export interface WireOp { id: number; jobId: string; op: "write_files" | "exec" | "set_egress" | "destroy"; payload: Record<string, any> }
export interface AgentSettings { paused: boolean; allowAgentTasks: boolean; agentTaskApproval: "always" | "never"; modules: string[]; name: string; pausedReason?: string }
export interface PollResponse { jobs: WireJob[]; ops: WireOp[]; cancel: string[]; approved?: string[]; settings: AgentSettings; serverTime: string }
export interface JobEvent { type: "log" | "finding" | "status"; data: Record<string, unknown> }
export interface JobUpdate {
  status?: "running" | "awaiting_approval" | "succeeded" | "failed" | "cancelled" | "denied";
  session?: { workdir: string; egressEnforcement: EgressEnforcement; backend?: string; isolation?: string; sandboxId?: string };
  result?: Record<string, unknown>;
  error?: string;
  events?: JobEvent[];
  tick?: { exitCode: number; durationMs: number };
  release?: boolean;
}
export interface ExecResult { exitCode: number; stdout: string; stderr: string; durationMs: number; timedOut?: boolean }
