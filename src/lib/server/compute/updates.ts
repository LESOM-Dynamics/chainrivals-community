import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { capOutput } from "@/lib/server/sandbox/types";
import { computeEdition } from "@edition/compute";
import { contributeFindingToCloud } from "@/lib/server/cloudConnection/contribute";
import { ComputeError, getJob, type AgentRow, type JobRow } from "./store";
import type { CommandSpec, ComputeFinding, FindingSink, JobEvent, JobUpdate, OpResult } from "./types";

const MAX_EVENTS_PER_UPDATE = 100;
const MAX_EVENT_BYTES = 16_000;
const SEVERITIES = new Set(["critical", "high", "medium", "low", "info"]);
const FINAL = new Set(["succeeded", "failed", "cancelled", "denied"]);

function db() {
  const admin = getSupabaseAdmin();
  if (!admin) throw new ComputeError("Database not configured.", 503);
  return admin;
}

function boundedData(data: unknown): Record<string, unknown> {
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  const text = JSON.stringify(data);
  if (text.length <= MAX_EVENT_BYTES) return data as Record<string, unknown>;
  return { truncated: true, preview: text.slice(0, MAX_EVENT_BYTES) };
}

/** The id a finding is deduplicated on within one job: its key, else title + transaction, else title. */
export function findingKey(f: ComputeFinding): string {
  return (f.key || (f.txHash ? `${f.title}|${f.txHash}` : f.title)).slice(0, 400);
}

/** Normalise a finding reported by a machine; returns null when it has no title. */
export function normalizeFinding(raw: Record<string, unknown>): ComputeFinding | null {
  const title = typeof raw.title === "string" ? raw.title.trim().slice(0, 300) : "";
  if (!title) return null;
  const pick = (k: string, max: number) => (typeof raw[k] === "string" && (raw[k] as string).trim() ? (raw[k] as string).trim().slice(0, max) : undefined);
  return {
    ...raw,
    title,
    severity: SEVERITIES.has(String(raw.severity)) ? (raw.severity as ComputeFinding["severity"]) : "medium",
    chain: pick("chain", 40),
    address: pick("address", 120),
    txHash: pick("txHash", 140),
    detail: pick("detail", 4000),
    key: pick("key", 200),
  };
}

/** Deliver one finding to the watcher's sink (Threat Monitor alert or investigation timeline). */
async function deliverFinding(job: JobRow, finding: ComputeFinding): Promise<void> {
  const sink = (job.spec as unknown as CommandSpec).sink as FindingSink | undefined;
  if (!sink || sink.type === "events") return;
  const admin = db();
  const machine = `ChainRivals Compute${job.name ? ` · ${job.name}` : ""}`;
  if (sink.type === "monitor") {
    // Only monitors that belong to a member of the job's org.
    const { data: monitor } = await admin.from("monitored_contracts").select("id, user_id").eq("id", sink.monitorId).maybeSingle();
    if (!monitor) return;
    const { data: member } = await admin.from("organization_members").select("user_id").eq("org_id", job.org_id).eq("user_id", monitor.user_id).maybeSingle();
    if (!member) return;
    await admin.from("monitor_alerts").upsert(
      {
        monitor_id: monitor.id,
        alert_id: `compute:${job.id}:${finding.key || finding.txHash || finding.title}`.slice(0, 300),
        severity: finding.severity,
        alert_type: "compute_watch",
        message: finding.detail ? `${finding.title} — ${finding.detail}`.slice(0, 2000) : finding.title,
        tx_hash: finding.txHash || null,
        source: machine,
        observed_at: new Date().toISOString(),
      },
      { onConflict: "monitor_id,alert_id", ignoreDuplicates: true },
    );
    await admin.from("monitored_contracts").update({ last_alert_at: new Date().toISOString() }).eq("id", monitor.id);
    return;
  }
  if (sink.type === "investigation") {
    const { data: inv } = await admin.from("investigations").select("id, org_id").eq("id", sink.investigationId).eq("org_id", job.org_id).maybeSingle();
    if (!inv) return;
    // Cloud only (Investigator tables); a Community database simply has no timeline table.
    await admin
      .from("investigation_timeline_events")
      .insert({
        investigation_id: inv.id,
        org_id: job.org_id,
        kind: "compute_watch",
        title: finding.title,
        body: finding.detail || null,
        confidence: "observed",
        metadata: { source: machine, jobId: job.id, severity: finding.severity, chain: finding.chain, address: finding.address, txHash: finding.txHash, key: finding.key },
      })
      .then(
        () => undefined,
        () => undefined,
      );
  }
}

/** Apply a status/result/events update the agent sent for one of its jobs. */
export async function applyJobUpdate(agent: AgentRow, jobId: string, update: JobUpdate): Promise<JobRow> {
  const job = await getJob(jobId);
  if (!job || job.agent_id !== agent.id) throw new ComputeError("Job not found for this machine.", 404);
  return applyUpdate(job, update, { agent });
}

/**
 * Apply an update to a job: from the machine running it, or (target "cloud") from the linked
 * ChainRivals Cloud workspace that runs it for this self-hosted install.
 */
export async function applyUpdate(job: JobRow, update: JobUpdate, opts: { agent?: AgentRow | null } = {}): Promise<JobRow> {
  const admin = db();
  const agent = opts.agent || null;

  const patch: Record<string, unknown> = {};
  const events: JobEvent[] = Array.isArray(update.events) ? update.events.slice(0, MAX_EVENTS_PER_UPDATE) : [];

  if (update.release && job.kind === "watch" && !FINAL.has(job.status)) {
    // The machine is shutting down (restart, update, reboot): the watcher waits in the queue and resumes,
    // on the same machine if it is pinned there, otherwise on the next machine that can take it.
    const pinned = Boolean((job.spec as { pinAgent?: boolean } | null)?.pinAgent);
    patch.status = "queued";
    patch.lease_expires_at = null;
    if (!pinned) patch.agent_id = null;
    events.push({ type: "log", data: { message: pinned ? "The machine shut down; the watcher resumes when it is back." : "The machine shut down; the watcher resumes on the next available machine." } });
  } else if (update.status && !FINAL.has(job.status)) {
    const next = update.status;
    if (next === "running" && (job.status === "awaiting_approval" || job.status === "running")) patch.status = "running";
    else if (next === "awaiting_approval" && job.status === "running") patch.status = "awaiting_approval";
    else if (FINAL.has(next)) {
      // A watcher only ends when it is cancelled, denied or fails to start; ticks keep it running.
      patch.status = next;
      patch.finished_at = new Date().toISOString();
      patch.lease_expires_at = null;
    }
    if (patch.status && patch.status !== job.status) events.push({ type: "status", data: { from: job.status, to: patch.status } });
  }
  if (update.session && typeof update.session === "object") {
    patch.session = {
      workdir: String(update.session.workdir || ""),
      egressEnforcement: ["dynamic", "static", "none"].includes(update.session.egressEnforcement) ? update.session.egressEnforcement : "none",
      backend: update.session.backend ? String(update.session.backend).slice(0, 32) : undefined,
      isolation: update.session.isolation ? String(update.session.isolation).slice(0, 32) : undefined,
      sandboxId: update.session.sandboxId ? String(update.session.sandboxId).slice(0, 80) : undefined,
    };
  }
  if (update.result && typeof update.result === "object") {
    const r = { ...update.result } as Record<string, unknown>;
    for (const k of ["stdout", "stderr"]) if (typeof r[k] === "string") r[k] = capOutput(r[k] as string, 200_000);
    patch.result = r;
  }
  if (typeof update.error === "string") patch.error = update.error.slice(0, 2000);
  if (update.tick && job.kind === "watch") {
    patch.runs = job.runs + 1;
    patch.last_run_at = new Date().toISOString();
  }

  const rows: Array<Record<string, unknown>> = [];
  const found = new Map<string, ComputeFinding>();
  for (const ev of events) {
    if (!ev || !["log", "finding", "status"].includes(ev.type)) continue;
    if (ev.type === "finding") {
      const f = normalizeFinding((ev.data || {}) as Record<string, unknown>);
      if (f && !found.has(findingKey(f))) found.set(findingKey(f), f);
    } else {
      rows.push({ job_id: job.id, org_id: job.org_id, type: ev.type, data: boundedData(ev.data) });
    }
  }
  // Findings already recorded for this job (a watcher that restarted or moved machines) are dropped here,
  // so they reach Threat Monitor and the case timeline once.
  const toDeliver: ComputeFinding[] = [];
  if (found.size) {
    const { data: fresh, error } = await admin
      .from("compute_events")
      .upsert(
        [...found].map(([key, f]) => ({ job_id: job.id, org_id: job.org_id, type: "finding", data: boundedData(f), dedupe_key: key })),
        { onConflict: "job_id,dedupe_key", ignoreDuplicates: true },
      )
      .select("dedupe_key");
    if (error) throw new ComputeError(error.message, 500);
    for (const r of (fresh || []) as Array<{ dedupe_key: string }>) {
      const f = found.get(r.dedupe_key);
      if (f) toDeliver.push(f);
    }
    if (toDeliver.length) patch.findings = job.findings + toDeliver.length;
  }

  let updated = job;
  if (Object.keys(patch).length) {
    const { data, error } = await admin.from("compute_jobs").update(patch).eq("id", job.id).select("*").single();
    if (error) throw new ComputeError(error.message, 500);
    updated = data as JobRow;
  }
  if (rows.length) await admin.from("compute_events").insert(rows);
  for (const f of toDeliver) {
    await deliverFinding(updated, f).catch((e) => console.error("compute finding sink failed", e));
    await computeEdition.onFinding(updated, f).catch(() => undefined);
    await contributeFindingToCloud(updated, f).catch(() => undefined);
  }

  // Hosted-pool metering (Cloud): watcher scans by their duration, other jobs from start to end.
  if (agent?.kind === "hosted") {
    if (update.tick && job.kind === "watch") await computeEdition.recordUsage(agent, job, Math.ceil((update.tick.durationMs || 0) / 1000)).catch(() => undefined);
    else if (patch.status && FINAL.has(patch.status as string) && job.kind !== "watch" && job.started_at) {
      await computeEdition.recordUsage(agent, job, Math.ceil((Date.now() - new Date(job.started_at).getTime()) / 1000)).catch(() => undefined);
    }
  }
  // An approval given in the app is audited when it is given; the machine then only starts the job.
  const approvedHere = job.status === "awaiting_approval" && patch.status === "running" && !job.approved_at;
  if (patch.status && patch.status !== job.status && (FINAL.has(patch.status as string) || approvedHere)) {
    const action = patch.status === "running" ? "job.approved" : `job.${patch.status}`;
    await computeEdition
      .audit({
        orgId: job.org_id,
        actor: agent ? { type: "machine", id: agent.id } : { type: "cloud_link" },
        action,
        target: { type: "job", id: job.id, name: job.name },
        details: { machine: agent?.name || null, ...(update.error ? { error: update.error.slice(0, 300) } : {}), ...(action === "job.approved" ? { where: "machine" } : {}) },
      })
      .catch(() => undefined);
  }
  return updated;
}

/** Results of sandbox session steps. Only ops of the agent's own jobs are accepted. */
export async function applyOpResults(agent: AgentRow, results: OpResult[]): Promise<number> {
  const admin = db();
  let applied = 0;
  for (const r of (results || []).slice(0, 50)) {
    if (!r || typeof r.opId !== "number") continue;
    const { data: op } = await admin.from("compute_ops").select("id, job_id, status").eq("id", r.opId).maybeSingle();
    if (!op || (op.status !== "sent" && op.status !== "pending")) continue;
    const { data: job } = await admin.from("compute_jobs").select("agent_id").eq("id", op.job_id).maybeSingle();
    if (!job || job.agent_id !== agent.id) continue;
    const result = r.result && typeof r.result === "object" ? { ...r.result } : null;
    if (result) for (const k of ["stdout", "stderr"]) if (typeof result[k] === "string") result[k] = capOutput(result[k] as string);
    await admin
      .from("compute_ops")
      .update({ status: r.ok ? "done" : "error", result, error: r.ok ? null : String(r.error || "Step failed on the machine.").slice(0, 2000), done_at: new Date().toISOString() })
      .eq("id", op.id);
    applied++;
  }
  return applied;
}
