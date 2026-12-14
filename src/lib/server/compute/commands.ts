import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import type { EgressPolicy, SandboxFile } from "@/lib/server/sandbox/types";
import { computeEdition } from "@edition/compute";
import { ComputeError, createJob, getAgent, isOnline, listAgents, pickAgent, type AgentRow, type JobRow } from "./store";
import type { CommandSpec, FindingSink } from "./types";
import { queueViaCloudLink } from "./remote";

export interface CommandJobInput {
  kind?: "command" | "watch";
  name?: string;
  machineId?: string;
  /**
   * Run always-on on ChainRivals-hosted VMs instead of an own machine: the hosted pool in
   * ChainRivals Cloud, or the linked Cloud workspace on a self-hosted install.
   */
  hosted?: boolean;
  command?: string;
  files?: SandboxFile[];
  env?: Record<string, string>;
  timeoutSeconds?: number;
  egress?: EgressPolicy | { mode: string; domains?: string[] };
  secretRefs?: string[];
  shareRefs?: string[];
  resultPolicy?: "full" | "summary";
  allowSecretHosts?: boolean;
  intervalSeconds?: number;
  sink?: FindingSink;
  module?: string;
}

export interface CommandJobActor {
  orgId: string;
  userId: string | null;
  isAdmin: boolean;
  via: "app" | "agent_api" | "investigator" | "cloud_link";
}

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const HOST_RE = /^(\*\.)?[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i;

function egressFrom(raw: CommandJobInput["egress"], via: CommandJobActor["via"]): EgressPolicy {
  if (!raw || typeof raw !== "object") return { mode: "deny-all" };
  if (raw.mode === "allow-all") {
    if (via === "agent_api") throw new ComputeError("Agent tasks can't open unrestricted network access; list the hosts they need (egress.mode = allowlist).");
    return { mode: "allow-all" };
  }
  if (raw.mode === "allowlist") {
    const domains = [...new Set((raw.domains || []).map((d) => String(d).trim().toLowerCase()).filter(Boolean))];
    const bad = domains.find((d) => !HOST_RE.test(d));
    if (bad) throw new ComputeError(`"${bad}" is not a host name.`);
    if (domains.length > 50) throw new ComputeError("At most 50 allowed hosts.");
    return { mode: "allowlist", domains };
  }
  return { mode: "deny-all" };
}

function names(list: unknown, label: string): string[] | undefined {
  if (list == null) return undefined;
  if (!Array.isArray(list)) throw new ComputeError(`${label} must be a list of names.`);
  const out = [...new Set(list.map(String))];
  const bad = out.find((n) => !NAME_RE.test(n));
  if (bad) throw new ComputeError(`${label}: "${bad}" is not a valid name (letters, digits, underscore).`);
  return out.slice(0, 20);
}

async function validateSink(orgId: string, sink: FindingSink | undefined): Promise<FindingSink | undefined> {
  if (!sink || sink.type === "events") return sink ? { type: "events" } : undefined;
  const admin = getSupabaseAdmin();
  if (!admin) throw new ComputeError("Database not configured.", 503);
  if (sink.type === "monitor") {
    const { data: monitor } = await admin.from("monitored_contracts").select("id, user_id").eq("id", sink.monitorId).maybeSingle();
    const { data: member } = monitor
      ? await admin.from("organization_members").select("user_id").eq("org_id", orgId).eq("user_id", monitor.user_id).maybeSingle()
      : { data: null };
    if (!monitor || !member) throw new ComputeError("That monitored contract is not in this workspace.", 404);
    return { type: "monitor", monitorId: monitor.id };
  }
  if (sink.type === "investigation") {
    const { data: inv } = await admin.from("investigations").select("id").eq("id", sink.investigationId).eq("org_id", orgId).maybeSingle();
    if (!inv) throw new ComputeError("That investigation is not in this workspace.", 404);
    return { type: "investigation", investigationId: inv.id };
  }
  throw new ComputeError("Unknown findings destination.");
}

/** Which machine runs it: the one asked for, else the least busy online one, else (allowed) the hosted pool. */
async function chooseMachine(actor: CommandJobActor, input: CommandJobInput, kind: "command" | "watch"): Promise<{ agent: AgentRow | null; target: "org" | "hosted" | "cloud" }> {
  if (input.hosted) {
    const pool = computeEdition.hostedPool;
    if (!pool) return { agent: null, target: "cloud" };
    await pool.assertCanQueue(actor.orgId, kind);
    return { agent: null, target: "hosted" };
  }
  if (input.machineId) {
    const agent = await getAgent(actor.orgId, input.machineId);
    if (!agent) throw new ComputeError("Machine not found in this workspace.", 404);
    return { agent, target: "org" };
  }
  const agents = await listAgents(actor.orgId);
  if (!agents.length) throw new ComputeError("Pair a machine first (ChainRivals → Compute → Pair a machine).", 409);
  const gates = await Promise.all(agents.map((a) => computeEdition.policy.agentGate(a).catch(() => ({ paused: false }))));
  const open = agents.filter((_, i) => !gates[i].paused);
  const eligible = actor.via === "agent_api" ? open.filter((a) => a.allow_agent_tasks) : open;
  const agent = pickAgent(eligible, { module: input.module }) || eligible.find((a) => isOnline(a)) || null;
  if (!agent) {
    throw new ComputeError(
      actor.via === "agent_api" ? "No machine allows agent tasks. Turn on “Allow agent tasks” for a machine in ChainRivals → Compute." : "None of your machines is online.",
      409,
    );
  }
  return { agent, target: "org" };
}

/** Validate and queue a command or watcher. */
export async function queueCommandJob(actor: CommandJobActor, input: CommandJobInput): Promise<JobRow> {
  const kind = input.kind === "watch" ? "watch" : "command";
  const command = typeof input.command === "string" ? input.command : "";
  if (!command.trim()) throw new ComputeError("A command is required.");
  const files = Array.isArray(input.files) ? input.files : [];
  if (files.length > 100) throw new ComputeError("At most 100 files.");
  for (const f of files) {
    if (!f || typeof f.path !== "string" || !f.path || f.path.startsWith("/") || f.path.split("/").includes("..")) throw new ComputeError("File paths must be relative and stay inside the sandbox.");
    if (typeof f.content !== "string") throw new ComputeError(`File ${f.path} needs text content.`);
  }
  if (files.reduce((n, f) => n + f.content.length, 0) > 4_000_000) throw new ComputeError("Files are too large (4 MB total).");
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.env || {})) {
    if (!NAME_RE.test(k) || typeof v !== "string") throw new ComputeError(`Environment variable ${k} is not valid.`);
    env[k] = v.slice(0, 8000);
  }
  const timeoutMs = Math.min(Math.max(Number(input.timeoutSeconds) || 300, 5), kind === "watch" ? 600 : 3600) * 1000;
  const intervalSeconds = kind === "watch" ? Math.max(30, Math.floor(Number(input.intervalSeconds) || 300)) : null;

  const { agent, target } = await chooseMachine(actor, input, kind);
  if (agent && actor.userId && !actor.isAdmin && agent.paired_by !== actor.userId && actor.via !== "agent_api") {
    throw new ComputeError("Only workspace admins and the person who paired a machine can run commands on it.", 403);
  }
  if (actor.via === "agent_api" && agent && !agent.allow_agent_tasks) {
    throw new ComputeError(`“${agent.name}” does not allow agent tasks. Turn it on in ChainRivals → Compute.`, 403);
  }

  const spec: CommandSpec = {
    command,
    files: files.length ? files : undefined,
    env: Object.keys(env).length ? env : undefined,
    timeoutMs,
    egress: egressFrom(input.egress, actor.via),
    secretRefs: names(input.secretRefs, "secretRefs"),
    shareRefs: names(input.shareRefs, "shareRefs"),
    resultPolicy: input.resultPolicy === "summary" ? "summary" : "full",
    allowSecretHosts: input.allowSecretHosts === true || undefined,
    sink: await validateSink(actor.orgId, input.sink),
    pinAgent: Boolean(input.machineId),
  };

  const name = input.name || (kind === "watch" ? "Watcher" : command.split("\n")[0].slice(0, 80));
  // A self-hosted install without a hosted pool: run it in the linked ChainRivals Cloud workspace.
  if (target === "cloud") return queueViaCloudLink(actor, { kind, spec, name, intervalSeconds, module: input.module });

  const decision = await computeEdition.policy.beforeQueue({
    orgId: actor.orgId,
    userId: actor.userId,
    via: actor.via,
    kind,
    agent,
    target,
    module: input.module || null,
    usesSecrets: Boolean(spec.secretRefs?.length),
  });
  const job = await createJob({
    orgId: actor.orgId,
    kind,
    spec,
    name,
    module: input.module,
    agentId: agent?.id || null,
    target,
    requiresApproval: decision.requiresApproval ?? (actor.via === "agent_api" && (agent?.agent_task_approval ?? "always") === "always"),
    approvalMode: decision.approvalMode,
    intervalSeconds,
    createdBy: actor.userId,
    createdVia: actor.via,
  });
  await computeEdition.audit({
    orgId: actor.orgId,
    actor: { type: actor.via === "app" ? "user" : actor.via, id: actor.userId },
    action: "job.queued",
    target: { type: "job", id: job.id, name: job.name },
    details: { kind, target, machine: agent?.name || null, approval: job.requires_approval ? job.approval_mode : null, secrets: spec.secretRefs || [], egress: spec.egress?.mode },
  });
  return job;
}
