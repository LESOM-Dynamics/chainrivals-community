import { createHash, randomBytes } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import {
  AGENT_TOKEN_PREFIX,
  LEASE_MS,
  ONLINE_WINDOW_MS,
  type AgentKind,
  type AgentPollRequest,
  type AgentSettings,
  type BackendInfo,
  type CommandSpec,
  type JobKind,
  type JobStatus,
  type OpKind,
  type SessionSpec,
  type WireJob,
  type WireOp,
} from "./types";

/* ── tokens & pairing codes ─────────────────────────────────────────────── */

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function newAgentToken(): string {
  return `${AGENT_TOKEN_PREFIX}${randomBytes(32).toString("hex")}`;
}

/** No 0/O, 1/I/L, so codes survive being read aloud or retyped. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function newPairingCode(): string {
  const bytes = randomBytes(8);
  let out = "";
  for (let i = 0; i < 8; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}
export function normalizePairingCode(code: string): string {
  return String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export const PAIRING_TTL_MS = 15 * 60_000;

/* ── rows ───────────────────────────────────────────────────────────────── */

export interface AgentRow {
  id: string;
  org_id: string | null;
  paired_by: string | null;
  name: string;
  kind: AgentKind;
  platform: string | null;
  arch: string | null;
  hostname: string | null;
  version: string | null;
  token_prefix: string;
  backends: BackendInfo[];
  active_backend: string | null;
  state: string;
  state_message: string | null;
  capacity: number;
  running: number;
  egress: string | null;
  paused: boolean;
  allow_agent_tasks: boolean;
  agent_task_approval: "always" | "never";
  modules: string[];
  last_seen_at: string | null;
  created_at: string;
  revoked_at: string | null;
}

export interface JobRow {
  id: string;
  org_id: string;
  agent_id: string | null;
  target: "org" | "hosted" | "cloud";
  kind: JobKind;
  name: string | null;
  module: string | null;
  spec: Record<string, unknown>;
  status: JobStatus;
  requires_approval: boolean;
  approval_mode: "machine" | "cloud" | "either";
  approved_by: string | null;
  approved_at: string | null;
  remote_job_id: string | null;
  session: Record<string, unknown> | null;
  result: Record<string, unknown> | null;
  error: string | null;
  lease_expires_at: string | null;
  interval_seconds: number | null;
  next_run_at: string | null;
  last_run_at: string | null;
  runs: number;
  findings: number;
  created_by: string | null;
  created_via: string;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

const AGENT_COLUMNS =
  "id, org_id, paired_by, name, kind, platform, arch, hostname, version, token_prefix, backends, active_backend, state, state_message, capacity, running, egress, paused, allow_agent_tasks, agent_task_approval, modules, last_seen_at, created_at, revoked_at";

export class ComputeError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    /** Machine-readable reason (e.g. "plan_required") and where to upgrade, for 402s. */
    readonly extra: { code?: string; upgradeUrl?: string } = {},
  ) {
    super(message);
  }
}

function db() {
  const admin = getSupabaseAdmin();
  if (!admin) throw new ComputeError("ChainRivals Compute needs the database (Supabase) to be configured.", 503);
  return admin;
}

export function isOnline(agent: Pick<AgentRow, "last_seen_at" | "revoked_at">, now = Date.now()): boolean {
  if (agent.revoked_at || !agent.last_seen_at) return false;
  return now - new Date(agent.last_seen_at).getTime() < ONLINE_WINDOW_MS;
}

/** What the app shows for a machine (never the token hash). */
export function publicAgent(row: AgentRow, now = Date.now()) {
  const online = isOnline(row, now);
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    platform: row.platform,
    arch: row.arch,
    hostname: row.hostname,
    version: row.version,
    tokenPrefix: row.token_prefix,
    backends: row.backends || [],
    activeBackend: row.active_backend,
    state: online ? row.state : ("offline" as const),
    stateMessage: row.state_message,
    online,
    capacity: row.capacity,
    running: row.running,
    egress: row.egress,
    paused: row.paused,
    allowAgentTasks: row.allow_agent_tasks,
    agentTaskApproval: row.agent_task_approval,
    modules: row.modules,
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at,
  };
}
export type PublicAgent = ReturnType<typeof publicAgent>;

export function publicJob(row: JobRow) {
  const spec = { ...(row.spec || {}) } as Record<string, unknown>;
  // File contents can be large; the list view only needs their names.
  if (Array.isArray(spec.files)) spec.files = (spec.files as Array<{ path: string }>).map((f) => ({ path: f.path }));
  return {
    id: row.id,
    agentId: row.agent_id,
    target: row.target,
    kind: row.kind,
    name: row.name,
    module: row.module,
    spec,
    status: row.status,
    requiresApproval: row.requires_approval,
    approvalMode: row.approval_mode || "machine",
    session: row.session,
    result: row.result,
    error: row.error,
    intervalSeconds: row.interval_seconds,
    lastRunAt: row.last_run_at,
    runs: row.runs,
    findings: row.findings,
    createdVia: row.created_via,
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

/* ── pairing ────────────────────────────────────────────────────────────── */

export async function createPairing(opts: { orgId: string; userId: string; kind?: "desktop" | "server" }) {
  const code = newPairingCode();
  const expiresAt = new Date(Date.now() + PAIRING_TTL_MS).toISOString();
  const { error } = await db()
    .from("compute_pairings")
    .insert({ org_id: opts.orgId, created_by: opts.userId, code_hash: sha256(normalizePairingCode(code)), kind: opts.kind || "desktop", expires_at: expiresAt });
  if (error) throw new ComputeError(`Could not create a pairing code: ${error.message}`, 500);
  return { code, expiresAt };
}

export interface RegisterInput {
  code?: string;
  /** A hosted-pool machine (the caller has already checked the pool token; ChainRivals Cloud only). */
  hosted?: boolean;
  name?: string;
  kind?: AgentKind;
  platform?: string;
  arch?: string;
  hostname?: string;
  version?: string;
}

function clip(v: unknown, max: number): string | null {
  return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
}

export async function registerAgent(input: RegisterInput): Promise<{ agentId: string; token: string; orgId: string | null; kind: AgentKind }> {
  const admin = db();
  let orgId: string | null = null;
  let pairedBy: string | null = null;
  let kind: AgentKind = input.kind === "server" ? "server" : "desktop";
  let pairingId: string | null = null;

  if (input.hosted) {
    kind = "hosted";
  } else {
    const normalized = normalizePairingCode(input.code || "");
    if (normalized.length !== 8) throw new ComputeError("Enter the 8-character pairing code shown in ChainRivals → Compute.", 400);
    const { data: pairing } = await admin
      .from("compute_pairings")
      .select("id, org_id, created_by, kind, expires_at, used_at")
      .eq("code_hash", sha256(normalized))
      .maybeSingle();
    if (!pairing) throw new ComputeError("That pairing code is not valid. Create a new one in ChainRivals → Compute.", 404);
    if (pairing.used_at) throw new ComputeError("That pairing code was already used. Create a new one.", 409);
    if (new Date(pairing.expires_at).getTime() < Date.now()) throw new ComputeError("That pairing code expired. Create a new one.", 410);
    // Claim the code first so two machines can't pair with it.
    const { data: claimed } = await admin
      .from("compute_pairings")
      .update({ used_at: new Date().toISOString() })
      .eq("id", pairing.id)
      .is("used_at", null)
      .select("id")
      .maybeSingle();
    if (!claimed) throw new ComputeError("That pairing code was already used. Create a new one.", 409);
    orgId = pairing.org_id;
    pairedBy = pairing.created_by;
    pairingId = pairing.id;
    if (input.kind === "server" || pairing.kind === "server") kind = "server";
  }

  const token = newAgentToken();
  const { data: agent, error } = await admin
    .from("compute_agents")
    .insert({
      org_id: orgId,
      paired_by: pairedBy,
      name: clip(input.name, 80) || clip(input.hostname, 80) || "My machine",
      kind,
      platform: clip(input.platform, 32),
      arch: clip(input.arch, 32),
      hostname: clip(input.hostname, 120),
      version: clip(input.version, 32),
      token_hash: sha256(token),
      token_prefix: token.slice(0, 10),
      // Servers and hosted pools run unattended; agent tasks stay off until the owner allows them.
      capacity: kind === "desktop" ? 2 : 4,
    })
    .select("id")
    .single();
  if (error || !agent) throw new ComputeError(`Could not register the machine: ${error?.message || "unknown error"}`, 500);
  if (pairingId) await admin.from("compute_pairings").update({ agent_id: agent.id }).eq("id", pairingId);
  return { agentId: agent.id as string, token, orgId, kind };
}

/* ── agent auth ─────────────────────────────────────────────────────────── */

export async function authenticateAgent(request: Request): Promise<AgentRow | null> {
  const header = request.headers.get("authorization") || "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!token.startsWith(AGENT_TOKEN_PREFIX) || token.length !== AGENT_TOKEN_PREFIX.length + 64) return null;
  const { data } = await db().from("compute_agents").select(AGENT_COLUMNS).eq("token_hash", sha256(token)).maybeSingle();
  if (!data || (data as AgentRow).revoked_at) return null;
  return data as AgentRow;
}

export function settingsFor(agent: AgentRow): AgentSettings {
  return {
    paused: agent.paused,
    allowAgentTasks: agent.allow_agent_tasks,
    agentTaskApproval: agent.agent_task_approval,
    modules: agent.modules,
    name: agent.name,
  };
}

/* ── agents (owner side) ────────────────────────────────────────────────── */

export async function listAgents(orgId: string): Promise<AgentRow[]> {
  const { data } = await db()
    .from("compute_agents")
    .select(AGENT_COLUMNS)
    .eq("org_id", orgId)
    .is("revoked_at", null)
    .order("created_at", { ascending: true });
  return (data || []) as AgentRow[];
}


export async function getAgent(orgId: string, agentId: string): Promise<AgentRow | null> {
  const { data } = await db().from("compute_agents").select(AGENT_COLUMNS).eq("id", agentId).eq("org_id", orgId).is("revoked_at", null).maybeSingle();
  return (data as AgentRow) || null;
}

export interface AgentSettingsPatch {
  name?: string;
  paused?: boolean;
  allowAgentTasks?: boolean;
  agentTaskApproval?: "always" | "never";
  modules?: string[];
  capacity?: number;
}

const MODULES = new Set(["watchtower", "investigator", "agents", "exploit_intel", "threat_monitor"]);

export async function updateAgentSettings(orgId: string, agentId: string, patch: AgentSettingsPatch): Promise<AgentRow> {
  const update: Record<string, unknown> = {};
  if (typeof patch.name === "string" && patch.name.trim()) update.name = patch.name.trim().slice(0, 80);
  if (typeof patch.paused === "boolean") update.paused = patch.paused;
  if (typeof patch.allowAgentTasks === "boolean") update.allow_agent_tasks = patch.allowAgentTasks;
  if (patch.agentTaskApproval === "always" || patch.agentTaskApproval === "never") update.agent_task_approval = patch.agentTaskApproval;
  if (Array.isArray(patch.modules)) update.modules = [...new Set(patch.modules.filter((m) => MODULES.has(m)))];
  if (typeof patch.capacity === "number" && patch.capacity >= 1 && patch.capacity <= 32) update.capacity = Math.floor(patch.capacity);
  if (!Object.keys(update).length) throw new ComputeError("Nothing to update.");
  const { data, error } = await db().from("compute_agents").update(update).eq("id", agentId).eq("org_id", orgId).is("revoked_at", null).select(AGENT_COLUMNS).maybeSingle();
  if (error) throw new ComputeError(error.message, 500);
  if (!data) throw new ComputeError("Machine not found.", 404);
  return data as AgentRow;
}

export async function revokeAgent(orgId: string, agentId: string): Promise<void> {
  const admin = db();
  const { data } = await admin
    .from("compute_agents")
    .update({ revoked_at: new Date().toISOString(), state: "offline" })
    .eq("id", agentId)
    .eq("org_id", orgId)
    .is("revoked_at", null)
    .select("id")
    .maybeSingle();
  if (!data) throw new ComputeError("Machine not found.", 404);
  await admin
    .from("compute_jobs")
    .update({ status: "cancelled", error: "The machine was removed.", finished_at: new Date().toISOString() })
    .eq("agent_id", agentId)
    .in("status", ["queued", "awaiting_approval", "running"]);
}

/** Choose a machine for a new sandbox or command: online, ready, not paused, with a free slot. */
export function pickAgent(agents: AgentRow[], opts: { module?: string; agentId?: string; now?: number } = {}): AgentRow | null {
  const now = opts.now ?? Date.now();
  const usable = agents.filter(
    (a) =>
      isOnline(a, now) &&
      !a.paused &&
      a.state === "ready" &&
      (!opts.agentId || a.id === opts.agentId) &&
      (a.kind === "hosted" || !opts.module || a.modules.includes(opts.module)),
  );
  usable.sort((a, b) => a.running / a.capacity - b.running / b.capacity || (a.kind === "hosted" ? 1 : 0) - (b.kind === "hosted" ? 1 : 0));
  return usable.find((a) => a.running < a.capacity) || null;
}


/* ── jobs ───────────────────────────────────────────────────────────────── */

export interface CreateJobInput {
  orgId: string;
  kind: JobKind;
  spec: CommandSpec | SessionSpec;
  name?: string;
  module?: string;
  agentId?: string | null;
  target?: "org" | "hosted" | "cloud";
  requiresApproval?: boolean;
  approvalMode?: "machine" | "cloud" | "either";
  /** target "cloud": the id of the job in the linked ChainRivals Cloud workspace. */
  remoteJobId?: string | null;
  intervalSeconds?: number | null;
  createdBy?: string | null;
  createdVia?: "app" | "sandbox" | "agent_api" | "investigator" | "cloud_link";
}

export async function createJob(input: CreateJobInput): Promise<JobRow> {
  if (input.kind === "watch") {
    const s = Number(input.intervalSeconds);
    if (!Number.isFinite(s) || s < 30) throw new ComputeError("Watchers run at most every 30 seconds.");
  }
  if (input.kind !== "session") {
    const cmd = (input.spec as CommandSpec).command;
    if (typeof cmd !== "string" || !cmd.trim()) throw new ComputeError("A command is required.");
    if (cmd.length > 60_000) throw new ComputeError("Command is too long (60 KB max).");
  }
  const { data, error } = await db()
    .from("compute_jobs")
    .insert({
      org_id: input.orgId,
      agent_id: input.agentId || null,
      target: input.target || "org",
      kind: input.kind,
      name: input.name?.slice(0, 120) || null,
      module: input.module || null,
      spec: input.spec,
      requires_approval: Boolean(input.requiresApproval),
      approval_mode: input.approvalMode || "machine",
      remote_job_id: input.remoteJobId || null,
      ...(input.target === "cloud" ? { status: "running", started_at: new Date().toISOString() } : {}),
      interval_seconds: input.kind === "watch" ? Math.floor(Number(input.intervalSeconds)) : null,
      created_by: input.createdBy || null,
      created_via: input.createdVia || "app",
    })
    .select("*")
    .single();
  if (error || !data) throw new ComputeError(`Could not queue the job: ${error?.message || "unknown error"}`, 500);
  return data as JobRow;
}

export async function getJob(jobId: string, orgId?: string): Promise<JobRow | null> {
  let q = db().from("compute_jobs").select("*").eq("id", jobId);
  if (orgId) q = q.eq("org_id", orgId);
  const { data } = await q.maybeSingle();
  return (data as JobRow) || null;
}

export async function listJobs(orgId: string, opts: { kind?: JobKind; limit?: number; agentId?: string } = {}): Promise<JobRow[]> {
  let q = db().from("compute_jobs").select("*").eq("org_id", orgId);
  if (opts.kind) q = q.eq("kind", opts.kind);
  if (opts.agentId) q = q.eq("agent_id", opts.agentId);
  const { data } = await q.order("created_at", { ascending: false }).limit(Math.min(opts.limit || 50, 200));
  return (data || []) as JobRow[];
}

export async function cancelJob(orgId: string, jobId: string): Promise<JobRow> {
  const { data } = await db()
    .from("compute_jobs")
    .update({ status: "cancelled", finished_at: new Date().toISOString(), lease_expires_at: null })
    .eq("id", jobId)
    .eq("org_id", orgId)
    .in("status", ["queued", "awaiting_approval", "running", "paused"])
    .select("*")
    .maybeSingle();
  if (!data) {
    const job = await getJob(jobId, orgId);
    if (!job) throw new ComputeError("Job not found.", 404);
    return job;
  }
  await db().from("compute_ops").update({ status: "error", error: "Job cancelled.", done_at: new Date().toISOString() }).eq("job_id", jobId).in("status", ["pending", "sent"]);
  return data as JobRow;
}

/** Pause or resume a watcher. */
export async function setWatcherPaused(orgId: string, jobId: string, paused: boolean): Promise<JobRow> {
  const job = await getJob(jobId, orgId);
  if (!job || job.kind !== "watch") throw new ComputeError("Watcher not found.", 404);
  if (paused && !["queued", "running", "awaiting_approval"].includes(job.status)) return job;
  if (!paused && job.status !== "paused") return job;
  const { data } = await db()
    .from("compute_jobs")
    .update(paused ? { status: "paused", lease_expires_at: null } : { status: "queued", agent_id: (job.spec as unknown as CommandSpec).pinAgent ? job.agent_id : null })
    .eq("id", jobId)
    .select("*")
    .single();
  return data as JobRow;
}

export async function jobEvents(jobId: string, opts: { afterId?: number; limit?: number; type?: string } = {}) {
  let q = db().from("compute_events").select("id, type, data, created_at").eq("job_id", jobId);
  if (opts.afterId) q = q.gt("id", opts.afterId);
  if (opts.type) q = q.eq("type", opts.type);
  const { data } = await q.order("id", { ascending: true }).limit(Math.min(opts.limit || 200, 1000));
  return (data || []) as Array<{ id: number; type: string; data: Record<string, unknown>; created_at: string }>;
}

export async function recentFindings(orgId: string, limit = 50) {
  const { data } = await db()
    .from("compute_events")
    .select("id, job_id, data, created_at")
    .eq("org_id", orgId)
    .eq("type", "finding")
    .order("id", { ascending: false })
    .limit(Math.min(limit, 200));
  return (data || []) as Array<{ id: number; job_id: string; data: Record<string, unknown>; created_at: string }>;
}

/* ── ops (sandbox session steps) ────────────────────────────────────────── */

export async function enqueueOp(jobId: string, op: OpKind, payload: Record<string, unknown>): Promise<number> {
  const { data, error } = await db().from("compute_ops").insert({ job_id: jobId, op, payload }).select("id").single();
  if (error || !data) throw new ComputeError(`Could not send the step to the machine: ${error?.message || "unknown error"}`, 500);
  return Number(data.id);
}

export async function getOp(opId: number) {
  const { data } = await db().from("compute_ops").select("id, status, result, error").eq("id", opId).maybeSingle();
  return data as { id: number; status: string; result: Record<string, unknown> | null; error: string | null } | null;
}

export function toWireJob(row: JobRow): WireJob {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    module: row.module,
    spec: row.spec as unknown as WireJob["spec"],
    requiresApproval: row.requires_approval,
    approvalMode: row.approval_mode || "machine",
    intervalSeconds: row.interval_seconds,
    createdVia: row.created_via,
  };
}

/* ── agent poll ─────────────────────────────────────────────────────────── */

const STATES = new Set(["starting", "ready", "error", "paused"]);
let lastLeaseSweep = 0;

/** Slots a machine has in use: what it reports, else every job it is running (older agents). */
export function busySlots(req: AgentPollRequest): number {
  const running = Array.isArray(req.running) ? Math.min(req.running.length, 64) : 0;
  return typeof req.busy === "number" && Number.isFinite(req.busy) ? Math.max(0, Math.min(Math.floor(req.busy), running)) : running;
}

/** Record the heartbeat, renew leases and return the agent's view of its running jobs. */
export async function recordHeartbeat(agent: AgentRow, req: AgentPollRequest): Promise<{ agent: AgentRow; cancel: string[] }> {
  const admin = db();
  const now = new Date();
  const running = Array.isArray(req.running) ? req.running.filter((id) => typeof id === "string").slice(0, 64) : [];
  const update: Record<string, unknown> = {
    last_seen_at: now.toISOString(),
    running: busySlots(req),
  };
  if (req.state && STATES.has(req.state)) update.state = agent.paused ? "paused" : req.state;
  if (typeof req.stateMessage === "string") update.state_message = req.stateMessage.slice(0, 500) || null;
  if (Array.isArray(req.backends)) update.backends = req.backends.slice(0, 8);
  if (req.activeBackend !== undefined) update.active_backend = req.activeBackend ? String(req.activeBackend).slice(0, 32) : null;
  if (req.egress === "dynamic" || req.egress === "static" || req.egress === "none") update.egress = req.egress;
  if (typeof req.version === "string") update.version = req.version.slice(0, 32);
  const { data } = await admin.from("compute_agents").update(update).eq("id", agent.id).select(AGENT_COLUMNS).single();

  let cancel: string[] = [];
  if (running.length) {
    const lease = new Date(now.getTime() + LEASE_MS).toISOString();
    await admin.from("compute_jobs").update({ lease_expires_at: lease }).eq("agent_id", agent.id).in("id", running).in("status", ["running", "awaiting_approval"]);
    const { data: rows } = await admin.from("compute_jobs").select("id, status").eq("agent_id", agent.id).in("id", running);
    const live = new Set((rows || []).filter((r) => r.status === "running" || r.status === "awaiting_approval").map((r) => r.id as string));
    cancel = running.filter((id) => !live.has(id));
  }
  // Leases are swept at most every 15 s per server instance.
  if (Date.now() - lastLeaseSweep > 15_000) {
    lastLeaseSweep = Date.now();
    await admin.rpc("compute_expire_leases").then(
      () => undefined,
      () => undefined,
    );
  }
  return { agent: ((data as AgentRow) || agent) as AgentRow, cancel };
}

export async function claimOps(agentId: string, limit = 20): Promise<WireOp[]> {
  const { data, error } = await db().rpc("compute_claim_ops", { p_agent: agentId, p_limit: limit });
  if (error) throw new ComputeError(`compute_claim_ops failed: ${error.message}`, 500);
  return ((data || []) as Array<{ id: number; job_id: string; op: OpKind; payload: Record<string, unknown> }>).map((o) => ({
    id: Number(o.id),
    jobId: o.job_id,
    op: o.op,
    payload: o.payload || {},
  }));
}

export async function claimJobs(agentId: string, limit: number): Promise<WireJob[]> {
  if (limit < 1) return [];
  const { data, error } = await db().rpc("compute_claim_jobs", { p_agent: agentId, p_limit: Math.min(limit, 8) });
  if (error) throw new ComputeError(`compute_claim_jobs failed: ${error.message}`, 500);
  return ((data || []) as JobRow[]).map(toWireJob);
}

/** Does the agent have a sandbox session open (then ops are polled quickly)? */
export async function hasOpenSession(agentId: string): Promise<boolean> {
  const { data } = await db().from("compute_jobs").select("id").eq("agent_id", agentId).eq("kind", "session").eq("status", "running").limit(1);
  return Boolean(data && data.length);
}

/** Mark a session finished from the server side (after its sandbox was destroyed). */
export async function completeJob(jobId: string, status: "succeeded" | "failed" = "succeeded", error?: string): Promise<void> {
  await db()
    .from("compute_jobs")
    .update({ status, finished_at: new Date().toISOString(), lease_expires_at: null, ...(error ? { error } : {}) })
    .eq("id", jobId)
    .in("status", ["queued", "awaiting_approval", "running"]);
}

/** Of the jobs a machine reports, those waiting for approval that someone approved in ChainRivals. */
export async function approvedJobIds(agentId: string, running?: string[]): Promise<string[]> {
  const ids = Array.isArray(running) ? running.filter((id) => typeof id === "string").slice(0, 64) : [];
  if (!ids.length) return [];
  const { data } = await db()
    .from("compute_jobs")
    .select("id")
    .eq("agent_id", agentId)
    .in("id", ids)
    .eq("status", "awaiting_approval")
    .not("approved_at", "is", null);
  return ((data || []) as Array<{ id: string }>).map((r) => r.id);
}

/** Jobs a machine is working on right now that take a slot (watchers only take one while scanning, so they are left out). */
export async function countActiveJobs(agentId: string): Promise<number> {
  const { count } = await db().from("compute_jobs").select("id", { count: "exact", head: true }).eq("agent_id", agentId).neq("kind", "watch").in("status", ["running", "awaiting_approval"]);
  return count || 0;
}
