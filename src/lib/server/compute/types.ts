/**
 * ChainRivals Compute — run sandboxes, commands and watchers in a VM on a machine you pair.
 *
 * Wire protocol between ChainRivals and `chainrivals-agent` (compute-agent/). The agent only ever
 * connects out (HTTPS long-poll), so machines behind NAT, home routers and firewalls work.
 *
 *   POST /api/compute/agent/register  { code, name, kind, platform, arch, hostname, version } -> { agentId, token, orgId }
 *   POST /api/compute/agent/poll      AgentPollRequest  -> AgentPollResponse   (waits up to ~20 s for work)
 *   POST /api/compute/agent/ops       { results: OpResult[] }
 *   POST /api/compute/agent/jobs/:id  JobUpdate
 *
 * Every agent call carries `Authorization: Bearer cra_…` (only a SHA-256 hash is stored).
 */
import type { EgressEnforcement, EgressPolicy, SandboxFile, SandboxSpec } from "@/lib/server/sandbox/types";

export const COMPUTE_PROTOCOL_VERSION = 1;
export const AGENT_TOKEN_PREFIX = "cra_";
/** A machine counts as online while it has polled within this window. */
export const ONLINE_WINDOW_MS = 45_000;
/** Running jobs are leased; the agent renews the lease on every poll. */
export const LEASE_MS = 90_000;
export const MAX_POLL_WAIT_MS = 20_000;

export type AgentKind = "desktop" | "server" | "hosted";
export type AgentState = "starting" | "ready" | "error" | "paused" | "offline";
export type JobKind = "session" | "command" | "watch";
export type JobStatus = "queued" | "awaiting_approval" | "running" | "succeeded" | "failed" | "cancelled" | "denied" | "paused";
export type OpKind = "write_files" | "exec" | "set_egress" | "destroy";

/** A VM backend the agent found on its machine. */
export interface BackendInfo {
  /** wsl2 | lima | docker | process */
  id: string;
  available: boolean;
  /** What isolates jobs from the host: "vm" (WSL2, Lima/vz, Lima/QEMU), "gvisor", "container", "none". */
  isolation: "vm" | "gvisor" | "container" | "none";
  /** What the in-VM runner can enforce once started. */
  egress?: EgressEnforcement;
  note?: string;
}

/** Finding a watcher or command reports by printing `::finding::{json}` on stdout. */
export interface ComputeFinding {
  title: string;
  severity?: "critical" | "high" | "medium" | "low" | "info";
  chain?: string;
  address?: string;
  txHash?: string;
  detail?: string;
  /** Stable id so the same finding is not reported twice. */
  key?: string;
  [extra: string]: unknown;
}

/** Where a watcher's findings go, besides the job's own event log. */
export type FindingSink =
  | { type: "events" }
  | { type: "monitor"; monitorId: string }
  | { type: "investigation"; investigationId: string };

/** Command and watcher jobs. Local names (secrets, shares) are resolved on the machine and never sent back. */
export interface CommandSpec {
  command: string;
  files?: SandboxFile[];
  env?: Record<string, string>;
  timeoutMs?: number;
  egress?: EgressPolicy;
  /** Names of secrets stored on the machine (`chainrivals-agent secrets set NAME`), injected as env vars. */
  secretRefs?: string[];
  /** Names of folders the owner shared on the machine (`chainrivals-agent shares add NAME PATH`), copied into the sandbox. */
  shareRefs?: string[];
  /** Let the command reach the hosts of URL-valued secrets it references (e.g. a local RPC URL), resolved on the machine. */
  allowSecretHosts?: boolean;
  /** "summary" returns only the exit code and the last lines of output. */
  resultPolicy?: "full" | "summary";
  /** Watchers only. */
  sink?: FindingSink;
  /** Keep the job on the machine it was created for, even after it goes offline. */
  pinAgent?: boolean;
}

export interface SessionSpec {
  sandbox: SandboxSpec;
}

export interface WireJob {
  id: string;
  kind: JobKind;
  name: string | null;
  module: string | null;
  spec: CommandSpec | SessionSpec;
  requiresApproval: boolean;
  /** Where the approval may happen: on the machine (default), in ChainRivals, or either. */
  approvalMode?: "machine" | "cloud" | "either";
  intervalSeconds: number | null;
  createdVia: string;
}

export interface WireOp {
  id: number;
  jobId: string;
  op: OpKind;
  payload: Record<string, unknown>;
}

export interface AgentPollRequest {
  version?: string;
  protocol?: number;
  state?: AgentState;
  stateMessage?: string;
  backends?: BackendInfo[];
  activeBackend?: string | null;
  egress?: EgressEnforcement | null;
  capacity?: number;
  /** Jobs the agent is still working on (their leases are renewed). */
  running?: string[];
  /** How long the server may hold the request open waiting for work. */
  waitMs?: number;
  /** How many new jobs the agent can take now. */
  free?: number;
  /** Slots in use now; watchers between scans do not count. Older agents omit it (then every running job counts). */
  busy?: number;
}

export interface AgentSettings {
  paused: boolean;
  allowAgentTasks: boolean;
  agentTaskApproval: "always" | "never";
  modules: string[];
  name: string;
  /** Why the machine is paused when a workspace rule (group, schedule) pauses it. */
  pausedReason?: string;
}

export interface AgentPollResponse {
  jobs: WireJob[];
  ops: WireOp[];
  /** Jobs the owner cancelled (or that were revoked); stop them and report "cancelled". */
  cancel: string[];
  /** Jobs waiting for approval that an approver approved in ChainRivals (Cloud approval policies). */
  approved: string[];
  settings: AgentSettings;
  serverTime: string;
}

export interface OpResult {
  opId: number;
  ok: boolean;
  result?: Record<string, unknown>;
  error?: string;
}

export interface JobEvent {
  type: "log" | "finding" | "status";
  data: Record<string, unknown>;
}

export interface JobUpdate {
  status?: Exclude<JobStatus, "queued" | "paused">;
  /** Sessions: what the sandbox reported once created. */
  session?: { workdir: string; egressEnforcement: EgressEnforcement; backend?: string; isolation?: string; sandboxId?: string };
  result?: Record<string, unknown>;
  error?: string;
  events?: JobEvent[];
  /** Watchers: one tick finished. */
  tick?: { exitCode: number; durationMs: number };
  /** Watchers: the machine is shutting down; queue the watcher again so it resumes (here or on another machine). */
  release?: boolean;
}
