/**
 * Always-on / hosted compute, edition by edition:
 *
 * - ChainRivals Cloud: jobs go to ChainRivals' hosted pool (src/ee, plan quotas).
 * - Self-hosted Community install: jobs go to the ChainRivals Cloud workspace the install is linked
 *   to (Cloud Link). The job is mirrored here (target "cloud", remote_job_id) and synced back:
 *   status, output and findings, which reach this install's Threat Monitor and timeline.
 */
import { computeEdition } from "@edition/compute";
import { CloudLinkError, cloudFetch, cloudWorkspaceInfo, getCloudConnection, type CloudConnection } from "@/lib/server/cloudConnection/client";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { ComputeError, createJob, getJob, type JobRow } from "./store";
import type { CommandSpec, JobEvent, JobUpdate } from "./types";
import { applyUpdate } from "./updates";
import type { CommandJobActor } from "./commands";

export interface RemoteComputeStatus {
  kind: "hosted" | "cloud_link";
  /** Can this workspace send always-on jobs there now? */
  available: boolean;
  linked?: boolean;
  online?: number;
  workspace?: string;
  plan?: string;
  reason?: string;
  upgradeUrl?: string;
  usage?: { hostedWatchers: number; hostedWatchersLimit: number; hostedMinutes: number; hostedMinutesLimit: number };
}

const LINK_HINT = "Link this install to a ChainRivals Cloud workspace (Compute → ChainRivals Cloud) to run always-on watchers on hosted VMs.";

export async function remoteComputeStatus(orgId: string): Promise<RemoteComputeStatus> {
  const pool = computeEdition.hostedPool;
  if (pool) {
    const s = await pool.status(orgId);
    return { kind: "hosted", available: s.allowed, online: s.online, reason: s.reason, upgradeUrl: s.upgradeUrl, usage: s.usage };
  }
  const conn = await getCloudConnection();
  if (!conn) return { kind: "cloud_link", available: false, linked: false, reason: LINK_HINT };
  try {
    const info = await cloudWorkspaceInfo(conn);
    const f = info.features;
    const room = f.hostedWatchers > 0 || f.hostedMinutes > 0;
    return {
      kind: "cloud_link",
      linked: true,
      available: room,
      workspace: info.workspace.name,
      plan: info.plan,
      reason: room ? undefined : `The linked workspace's ${info.plan} plan has no hosted compute.`,
      upgradeUrl: room ? undefined : `${conn.url}/pricing`,
      usage: { hostedWatchers: info.usage.hostedWatchers, hostedWatchersLimit: f.hostedWatchers, hostedMinutes: info.usage.hostedMinutes, hostedMinutesLimit: f.hostedMinutes },
    };
  } catch (e) {
    return { kind: "cloud_link", linked: true, available: false, reason: (e as Error).message };
  }
}

function linkError(e: unknown): never {
  if (e instanceof CloudLinkError) throw new ComputeError(e.message, e.status >= 500 ? 502 : e.status, e.extra);
  throw e;
}

/** Queue a command or watcher in the linked Cloud workspace and mirror it here. */
export async function queueViaCloudLink(
  actor: CommandJobActor,
  input: { kind: "command" | "watch"; spec: CommandSpec; name: string; intervalSeconds: number | null; module?: string },
): Promise<JobRow> {
  const conn = await getCloudConnection();
  if (!conn) throw new ComputeError(LINK_HINT, 409);
  if (input.spec.shareRefs?.length) throw new ComputeError("Shared folders live on your own machines; hosted VMs can't read them. Send the files with the job instead.");
  const { sink, pinAgent: _pin, ...spec } = input.spec;
  const remote = await cloudFetch<{ job: { id: string } }>(conn, "/jobs", {
    body: {
      kind: input.kind,
      name: input.name,
      command: spec.command,
      files: spec.files,
      env: spec.env,
      timeoutSeconds: spec.timeoutMs ? Math.round(spec.timeoutMs / 1000) : undefined,
      egress: spec.egress,
      secretRefs: spec.secretRefs,
      allowSecretHosts: spec.allowSecretHosts,
      resultPolicy: spec.resultPolicy,
      intervalSeconds: input.intervalSeconds ?? undefined,
      module: input.module,
    },
  }).catch(linkError);
  return createJob({
    orgId: actor.orgId,
    kind: input.kind,
    spec: { ...spec, sink },
    name: input.name,
    module: input.module,
    target: "cloud",
    remoteJobId: remote.job.id,
    intervalSeconds: input.intervalSeconds,
    createdBy: actor.userId,
    createdVia: actor.via,
  });
}

export async function cancelRemoteJob(job: JobRow): Promise<void> {
  if (!job.remote_job_id) return;
  const conn = await getCloudConnection();
  if (!conn) return;
  await cloudFetch(conn, `/jobs/${encodeURIComponent(job.remote_job_id)}/cancel`, { body: {} }).catch(() => undefined);
}

interface RemoteJobView {
  job: { status: string; result: Record<string, unknown> | null; error: string | null; runs: number; lastRunAt: string | null };
  events: Array<{ id: number; type: JobEvent["type"]; data: Record<string, unknown> }>;
}

const ACTIVE = ["queued", "awaiting_approval", "running", "paused"];
let lastSync = 0;

/**
 * Pull status, output and findings of jobs this install runs in its linked Cloud workspace.
 * Called by the Compute page (at most every 15 s per server) and by the cloud-sync cron.
 */
export async function syncRemoteJobs(opts: { orgId?: string; force?: boolean } = {}): Promise<{ synced: number; errors: number }> {
  if (computeEdition.hostedPool) return { synced: 0, errors: 0 };
  if (!opts.force && Date.now() - lastSync < 15_000) return { synced: 0, errors: 0 };
  lastSync = Date.now();
  const admin = getSupabaseAdmin();
  const conn = await getCloudConnection();
  if (!admin || !conn) return { synced: 0, errors: 0 };
  let q = admin.from("compute_jobs").select("*").eq("target", "cloud").in("status", ACTIVE).not("remote_job_id", "is", null).limit(100);
  if (opts.orgId) q = q.eq("org_id", opts.orgId);
  const { data } = await q;
  let synced = 0;
  let errors = 0;
  for (const job of (data || []) as JobRow[]) {
    try {
      await syncOne(conn, job);
      synced++;
    } catch {
      errors++;
    }
  }
  return { synced, errors };
}

async function syncOne(conn: CloudConnection, job: JobRow): Promise<void> {
  const admin = getSupabaseAdmin()!;
  const cursor = Number((job.session as { remoteCursor?: number } | null)?.remoteCursor) || 0;
  const view = await cloudFetch<RemoteJobView>(conn, `/jobs/${encodeURIComponent(job.remote_job_id!)}?after=${cursor}`);
  const events = view.events.filter((e) => e.type === "log" || e.type === "finding");
  const finalStatus = ["succeeded", "failed", "cancelled", "denied"].includes(view.job.status) ? (view.job.status as JobUpdate["status"]) : undefined;
  const update: JobUpdate = {
    events: events.map((e) => ({ type: e.type, data: e.data })),
    ...(view.job.result ? { result: view.job.result } : {}),
    ...(finalStatus ? { status: finalStatus, error: view.job.error || undefined } : {}),
  };
  const fresh = (await getJob(job.id)) || job;
  await applyUpdate(fresh, update);
  const nextCursor = view.events.reduce((m, e) => Math.max(m, Number(e.id) || 0), cursor);
  await admin
    .from("compute_jobs")
    .update({ session: { ...(fresh.session || {}), remoteCursor: nextCursor }, runs: view.job.runs || fresh.runs, last_run_at: view.job.lastRunAt || fresh.last_run_at })
    .eq("id", job.id);
}
