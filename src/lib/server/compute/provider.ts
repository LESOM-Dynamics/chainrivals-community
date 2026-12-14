import type { EgressEnforcement, ExecOptions, ExecResult, SandboxFile, SandboxProvider, SandboxSession, SandboxSpec } from "@/lib/server/sandbox/types";
import { cancelJob, completeJob, ComputeError, createJob, enqueueOp, getJob, getOp, type JobRow } from "./store";
import type { OpKind } from "./types";

export interface ComputeProviderCredentials {
  orgId: string;
  /** A specific machine; otherwise any online machine of the org (or the hosted pool). */
  agentId?: string;
  target?: "org" | "hosted";
  module?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function startTimeoutMs(): number {
  const v = Number(process.env.COMPUTE_SESSION_START_TIMEOUT_MS);
  return Number.isFinite(v) && v >= 5_000 ? v : 120_000;
}

async function waitForSession(jobId: string, timeoutMs: number, poll = 250): Promise<JobRow> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const job = await getJob(jobId);
    if (!job) throw new ComputeError("The sandbox job disappeared.", 500);
    if (job.status === "running" && job.session) return job;
    if (["failed", "cancelled", "denied", "succeeded"].includes(job.status)) {
      throw new ComputeError(job.error || `The machine ended the sandbox (${job.status}).`, 502);
    }
    if (Date.now() >= deadline) {
      await cancelJob(job.org_id, job.id).catch(() => undefined);
      throw new ComputeError(
        job.agent_id
          ? "Your machine took the job but did not start a sandbox in time (is its VM still starting?)."
          : "No paired machine picked up the sandbox in time. Check ChainRivals → Compute: is a machine online and not paused?",
        504,
      );
    }
    await sleep(poll);
  }
}

async function runOp<T extends Record<string, unknown>>(jobId: string, op: OpKind, payload: Record<string, unknown>, timeoutMs: number): Promise<T> {
  const id = await enqueueOp(jobId, op, payload);
  const deadline = Date.now() + timeoutMs;
  let delay = 100;
  for (;;) {
    const row = await getOp(id);
    if (row?.status === "done") return (row.result || {}) as T;
    if (row?.status === "error") throw new ComputeError(row.error || `The machine could not ${op.replace("_", " ")}.`, 502);
    if (Date.now() >= deadline) throw new ComputeError(`The machine did not answer the ${op.replace("_", " ")} step in time.`, 504);
    await sleep(delay);
    delay = Math.min(delay + 50, 300);
  }
}

/**
 * Sandbox provider backed by a paired machine (ChainRivals Compute). Each sandbox is a "session"
 * job: the machine's agent creates a sandbox in its VM (via the ChainRivals Runner running there)
 * and answers each step (write files, exec, egress, destroy) through the job queue.
 *
 * Egress is enforced by the in-VM runner (iptables per sandbox uid) when the VM allows it; the
 * session reports what it actually enforces. Like the self-hosted Runner, a paired machine is
 * outside ChainRivals' control, so runs only ever get the read-only RPC relay, never a keyed RPC URL.
 */
export function computeSandboxProvider(creds: ComputeProviderCredentials): SandboxProvider {
  return {
    id: "chainrivals_compute",
    name: "ChainRivals Compute (your machine)",
    egressEnforcement: "none",
    egressDecidedAtCreate: true,
    requiresRelay: true,
    async create(spec: SandboxSpec): Promise<SandboxSession> {
      const job = await createJob({
        orgId: creds.orgId,
        kind: "session",
        spec: { sandbox: { ...spec, env: spec.env || {} } },
        name: spec.labels?.purpose || spec.labels?.template || "Sandbox",
        module: creds.module,
        agentId: creds.agentId || null,
        target: creds.target || "org",
        createdVia: "sandbox",
      });
      const running = await waitForSession(job.id, startTimeoutMs());
      const session = running.session as { workdir: string; egressEnforcement: EgressEnforcement; backend?: string; isolation?: string };
      let destroyed = false;
      const execBudget = (ms?: number) => Math.min((ms || spec.timeoutMs || 600_000) + 60_000, 30 * 60_000);
      return {
        id: job.id,
        providerId: "chainrivals_compute",
        workdir: session.workdir,
        egressEnforcement: session.egressEnforcement,
        egressNote:
          session.egressEnforcement === "none"
            ? `Runs on your paired machine (${session.backend || "VM"}); outbound traffic is not restricted there.`
            : `Runs on your paired machine in ${session.backend || "a VM"} (${session.isolation || "isolated"}).`,
        async writeFiles(files: SandboxFile[]) {
          await runOp(job.id, "write_files", { files }, 120_000);
        },
        async exec(command: string, opts: ExecOptions = {}): Promise<ExecResult> {
          const r = await runOp<Record<string, unknown>>(job.id, "exec", { command, cwd: opts.cwd, env: opts.env, timeoutMs: opts.timeoutMs }, execBudget(opts.timeoutMs));
          return {
            exitCode: Number(r.exitCode ?? 1),
            stdout: String(r.stdout ?? ""),
            stderr: String(r.stderr ?? ""),
            durationMs: Number(r.durationMs ?? 0),
            ...(r.timedOut ? { timedOut: true } : {}),
          };
        },
        async setEgress(policy) {
          await runOp(job.id, "set_egress", { egress: policy }, 60_000);
        },
        async destroy() {
          if (destroyed) return;
          destroyed = true;
          const ok = await runOp(job.id, "destroy", {}, 60_000).then(
            () => true,
            () => false,
          );
          await completeJob(job.id, ok ? "succeeded" : "failed", ok ? undefined : "The machine did not confirm the sandbox was removed.").catch(() => undefined);
        },
      };
    },
  };
}
