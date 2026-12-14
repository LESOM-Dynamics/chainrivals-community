/** The contract between ChainRivals Compute (open source) and an edition (Community or Cloud). */
import type { AgentRow, JobRow } from "@/lib/server/compute/store";
import type { JobKind } from "@/lib/server/compute/types";

/** Where an agent task may be approved. */
export type ApprovalMode = "machine" | "cloud" | "either";

export interface ComputeAuditEvent {
  orgId: string | null;
  actor: { type: "user" | "machine" | "agent_api" | "investigator" | "cloud_link" | "system"; id?: string | null };
  /** e.g. machine.paired, machine.removed, machine.updated, job.queued, job.approved, job.denied, job.cancelled, job.finished, finding.reported */
  action: string;
  target?: { type: "machine" | "job" | "group" | "policy" | "link"; id: string; name?: string | null };
  details?: Record<string, unknown>;
}

export interface QueueContext {
  orgId: string;
  userId: string | null;
  via: "app" | "agent_api" | "investigator" | "cloud_link";
  kind: JobKind;
  /** The machine chosen, or null for the hosted pool / any machine. */
  agent: AgentRow | null;
  target: "org" | "hosted";
  module?: string | null;
  usesSecrets: boolean;
}

export interface QueueDecision {
  /** Force an approval step (true) or skip it (false); undefined keeps the machine's own setting. */
  requiresApproval?: boolean;
  approvalMode?: ApprovalMode;
}

export interface HostedPoolStatus {
  /** May this workspace send jobs to the hosted pool? */
  allowed: boolean;
  online: number;
  /** Why not, when not allowed (plan, quota). */
  reason?: string;
  upgradeUrl?: string;
  usage?: { hostedWatchers: number; hostedWatchersLimit: number; hostedMinutes: number; hostedMinutesLimit: number };
}

export interface ComputeEdition {
  edition: "community" | "cloud";
  /** Machines ChainRivals runs for its customers (Cloud only). */
  hostedPool: null | {
    /** Pool hosts register with an operator token instead of a pairing code. */
    verifyPoolToken(token: string): boolean;
    status(orgId: string): Promise<HostedPoolStatus>;
    /** Online, unrevoked pool machines. */
    listAgents(): Promise<AgentRow[]>;
    /** Throws a ComputeError (402/403) when the workspace may not queue this job on the pool. */
    assertCanQueue(orgId: string, kind: JobKind): Promise<void>;
  };
  policy: {
    /** Before a job is queued. Throws a ComputeError to refuse it. */
    beforeQueue(ctx: QueueContext): Promise<QueueDecision>;
    /** Whether a machine may take new work right now (its group is paused, outside its schedule, …). */
    agentGate(agent: AgentRow): Promise<{ paused: boolean; reason?: string }>;
  };
  /** Append to the workspace's audit trail. Must never throw. */
  audit(event: ComputeAuditEvent): Promise<void>;
  /** A finding was recorded (once) for a job: e.g. contribute it to the network intel feed. Must never throw. */
  onFinding(job: Pick<JobRow, "id" | "org_id" | "name">, finding: import("@/lib/server/compute/types").ComputeFinding): Promise<void>;
  /** Compute time a job used on a machine (hosted pool metering). Must never throw. */
  recordUsage(agent: AgentRow, job: Pick<JobRow, "id" | "org_id" | "kind">, seconds: number): Promise<void>;
}
