import { hostname } from "node:os";
import * as api from "./api";
import { ApiError } from "./api";
import { loadSecrets, type AgentConfig } from "./config";
import { log } from "./log";
import { chooseBackend, detectAll } from "./backends";
import type { Backend } from "./backends/common";
import type { AgentSettings, BackendInfo, CommandSpec, EgressEnforcement, JobEvent, SandboxSpec, WireJob, WireOp } from "./protocol";
import { RunnerClient } from "./runnerClient";
import { findingEvents, prepareCommand, redact, redactDeep, shapeResult } from "./jobs";

export type AgentState = "starting" | "ready" | "error" | "paused" | "unpaired" | "stopped";

interface Running {
  job: WireJob;
  sandboxId?: string;
  ops: Promise<void>;
  cancelled: boolean;
  status: string;
  startedAt: number;
  lastMessage?: string;
  wake?: () => void;
  approvedLocally?: boolean;
  approvedInCloud?: boolean;
  /** A watcher is mid-scan (between scans it is only a timer and takes no slot). */
  ticking?: boolean;
}

export interface Approval {
  job: WireJob;
  requestedAt: number;
  resolve: (ok: boolean) => void;
}

const APPROVAL_TIMEOUT_MS = 10 * 60_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The agent: keeps the VM's runner up, long-polls ChainRivals, runs jobs and reports back. */
export class ComputeAgent {
  state: AgentState = "starting";
  stateMessage = "Starting…";
  backends: BackendInfo[] = [];
  backend: Backend | null = null;
  backendInfo: BackendInfo | null = null;
  egress: EgressEnforcement | null = null;
  runner: RunnerClient | null = null;
  settings: AgentSettings | null = null;
  localPaused = false;
  readonly running = new Map<string, Running>();
  readonly approvals = new Map<string, Approval>();
  readonly history: Array<{ id: string; name: string | null; kind: string; status: string; at: number }> = [];
  private stopped = false;
  private listeners = new Set<() => void>();

  constructor(public cfg: AgentConfig) {}

  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private changed() {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        /* UI listener errors never stop the agent */
      }
    }
  }
  private setState(state: AgentState, message: string) {
    if (this.state !== state || this.stateMessage !== message) log(state === "error" ? "error" : "info", `${state}: ${message}`);
    this.state = state;
    this.stateMessage = message;
    this.changed();
  }

  /* ── VM ─────────────────────────────────────────────────────────────── */

  async startVm(): Promise<void> {
    for (;;) {
      if (this.stopped) return;
      try {
        this.setState("starting", "Looking for a VM backend…");
        const found = await detectAll(this.cfg.agentId);
        this.backends = found.map((f) => f.info);
        const pick = chooseBackend(this.cfg.backend, found, this.cfg);
        if ("error" in pick) throw new Error(pick.error);
        this.backend = pick.backend;
        this.backendInfo = pick.info;
        const ep = await pick.backend.start({ cfg: this.cfg, progress: (m) => this.setState("starting", m) });
        this.runner = new RunnerClient(ep.url, ep.token);
        const h = await this.runner.health();
        this.egress = h.egressEnforcement || "none";
        this.setState(
          "ready",
          `${pick.info.id}${pick.info.isolation !== "vm" ? ` (${pick.info.isolation})` : ""} · forge ${h.forge?.match(/\d+\.\d+\.\d+[\w.-]*/)?.[0] || (h.forge ? "installed" : "missing")} · egress ${this.egress}`,
        );
        void this.watchRunner();
        return;
      } catch (e) {
        this.runner = null;
        this.setState("error", (e as Error).message);
        await sleep(60_000);
      }
    }
  }

  /** If the runner stops answering (VM closed, laptop slept), restart it. */
  private async watchRunner() {
    let failures = 0;
    while (!this.stopped && this.runner) {
      await sleep(15_000);
      try {
        await this.runner.health();
        failures = 0;
      } catch {
        if (++failures >= 3) {
          log("warn", "Runner stopped answering; restarting the VM backend.");
          this.runner = null;
          void this.startVm();
          return;
        }
      }
    }
  }

  /* ── main loop ──────────────────────────────────────────────────────── */

  async run(): Promise<void> {
    void this.startVm();
    let backoff = 2_000;
    while (!this.stopped) {
      try {
        const ready = this.state === "ready" && Boolean(this.runner);
        const res = await api.poll(this.cfg, {
          state: this.localPaused ? "paused" : this.state === "ready" ? "ready" : this.state === "error" ? "error" : "starting",
          stateMessage: this.localPaused ? "Paused on this machine." : this.stateMessage,
          backends: this.backends,
          activeBackend: this.backendInfo?.id || null,
          egress: this.egress,
          running: [...this.running.keys()],
          busy: this.busy(),
          free: ready && !this.localPaused ? Math.max(0, this.capacity() - this.busy()) : 0,
          waitMs: ready ? 20_000 : 5_000,
          capacity: this.capacity(),
        });
        backoff = 2_000;
        this.settings = res.settings;
        if (res.settings.name && res.settings.name !== this.cfg.name) this.cfg.name = res.settings.name;
        for (const id of res.cancel) this.cancel(id, "Cancelled in ChainRivals.");
        for (const id of res.approved || []) this.approvedInCloud(id);
        for (const op of res.ops) this.enqueueOp(op);
        for (const job of res.jobs) void this.startJob(job);
        this.changed();
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) {
          this.stopped = true;
          await this.shutDownAfterRemoval();
          this.setState("unpaired", "This machine was removed in ChainRivals. Pair it again: chainrivals-agent pair <code>");
          break;
        }
        log("warn", `poll failed: ${(e as Error).message}`);
        await sleep(backoff);
        backoff = Math.min(backoff * 2, 60_000);
      }
    }
  }

  /**
   * The machine was removed in ChainRivals: end local work and shut the VM down, so nothing keeps
   * running (or holding its port) after the agent exits. A Docker runner belongs to this machine id
   * and is removed; a WSL distro or Lima VM is shared by later pairings and only stopped.
   */
  private async shutDownAfterRemoval() {
    for (const [id, r] of [...this.running]) {
      r.cancelled = true;
      r.wake?.();
      this.approvals.get(id)?.resolve(false);
      this.finish(id, "cancelled");
    }
    log("info", "This machine was removed in ChainRivals; shutting the VM down.");
    const backend = this.backend;
    await (this.backendInfo?.id === "docker" ? backend?.reset() : backend?.stop())?.catch((e: Error) => log("warn", `Could not stop the VM: ${e.message}`));
  }

  capacity() {
    return Math.max(1, Math.min(this.cfg.vmCpus ? this.cfg.vmCpus * 2 : 2, 8));
  }

  async stop() {
    this.stopped = true;
    // Watchers are handed back so they resume after a restart; other jobs end here.
    const pending: Promise<void>[] = [];
    for (const id of [...this.running.keys()]) {
      if (this.running.get(id)?.job.kind === "watch") pending.push(this.release(id));
      else pending.push(this.cancel(id, "The agent is shutting down."));
    }
    await Promise.race([Promise.allSettled(pending), sleep(5_000)]);
    await this.backend?.stop().catch(() => undefined);
    this.setState("stopped", "Stopped.");
  }

  /* ── jobs ───────────────────────────────────────────────────────────── */

  private finish(id: string, status: string) {
    const r = this.running.get(id);
    this.running.delete(id);
    if (r) {
      this.history.unshift({ id, name: r.job.name, kind: r.job.kind, status, at: Date.now() });
      this.history.splice(50);
    }
    this.changed();
  }

  private async report(jobId: string, update: Parameters<typeof api.updateJob>[2]) {
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        await api.updateJob(this.cfg, jobId, update);
        return;
      } catch (e) {
        if (e instanceof ApiError && e.status < 500 && e.status !== 429) {
          log("warn", `job ${jobId} update rejected: ${e.message}`);
          return;
        }
        await sleep(1000 * 2 ** attempt);
      }
    }
  }

  /** Hand a watcher back to ChainRivals (shutdown): it is queued again instead of ending. */
  private async release(id: string): Promise<void> {
    const r = this.running.get(id);
    if (!r) return;
    r.cancelled = true;
    r.wake?.();
    log("info", `watcher ${id} handed back; it resumes after the restart`);
    this.finish(id, "released");
    await this.report(id, { release: true });
  }

  cancel(id: string, reason: string): Promise<void> {
    const r = this.running.get(id);
    if (!r) return Promise.resolve();
    r.cancelled = true;
    r.wake?.();
    const approval = this.approvals.get(id);
    if (approval) approval.resolve(false);
    if (r.sandboxId && this.runner) void this.runner.destroy(r.sandboxId);
    log("info", `job ${id} cancelled: ${reason}`);
    const sent = this.report(id, { status: "cancelled", error: reason });
    this.finish(id, "cancelled");
    return sent;
  }

  async startJob(job: WireJob) {
    if (this.running.has(job.id)) return;
    const r: Running = { job, ops: Promise.resolve(), cancelled: false, status: "starting", startedAt: Date.now() };
    this.running.set(job.id, r);
    this.changed();
    log("info", `job ${job.id} (${job.kind}${job.name ? `: ${job.name}` : ""}) received`);
    try {
      if (job.kind === "session") return await this.startSession(r);
      if (job.requiresApproval && !(await this.awaitApproval(r))) return;
      if (job.kind === "command") return await this.runCommandJob(r);
      if (job.kind === "watch") return await this.runWatcher(r);
    } catch (e) {
      if (r.cancelled) return;
      log("error", `job ${job.id} failed: ${(e as Error).message}`);
      await this.report(job.id, { status: "failed", error: (e as Error).message });
      this.finish(job.id, "failed");
    }
  }

  /**
   * Agent tasks wait for an approval: here (dashboard, tray or `chainrivals-agent approve`), or, when
   * the workspace's policy says so, from an approver in ChainRivals (approvalMode "cloud" / "either").
   */
  private async awaitApproval(r: Running): Promise<boolean> {
    const mode = r.job.approvalMode || "machine";
    if (this.cfg.autoApproveAgentTasks && mode === "machine") return true;
    r.status = "awaiting approval";
    log("info", `job ${r.job.id} is waiting for approval ${mode === "cloud" ? "in ChainRivals" : mode === "either" ? "here or in ChainRivals" : "on this machine"}`);
    const ok = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), APPROVAL_TIMEOUT_MS);
      this.approvals.set(r.job.id, {
        job: r.job,
        requestedAt: Date.now(),
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
      });
      this.changed();
    });
    this.approvals.delete(r.job.id);
    this.changed();
    if (r.cancelled) return false;
    if (!ok) {
      await this.report(r.job.id, { status: "denied", error: mode === "cloud" ? "Not approved in ChainRivals in time." : "Not approved on the machine." });
      this.finish(r.job.id, "denied");
      return false;
    }
    // Only an approval given on this machine unlocks its secrets for an agent task.
    r.approvedLocally = !r.approvedInCloud;
    await this.report(r.job.id, { status: "running", events: [{ type: "log", data: { message: r.approvedInCloud ? "Approved in ChainRivals." : "Approved on the machine." } }] });
    return true;
  }

  /** An approver approved a waiting task in ChainRivals. */
  private approvedInCloud(jobId: string) {
    const a = this.approvals.get(jobId);
    const r = this.running.get(jobId);
    if (!a || !r || (a.job.approvalMode || "machine") === "machine") return;
    r.approvedInCloud = true;
    log("info", `job ${jobId} approved in ChainRivals`);
    a.resolve(true);
  }

  approve(jobId: string, ok: boolean): boolean {
    const a = this.approvals.get(jobId);
    // Tasks the workspace routes to approvers in ChainRivals can't be approved here (denying still works).
    if (a && ok && a.job.approvalMode === "cloud") return false;
    if (!a) return false;
    log("info", `job ${jobId} ${ok ? "approved" : "denied"} locally`);
    a.resolve(ok);
    return true;
  }

  private requireRunner(): RunnerClient {
    if (!this.runner) throw new Error("The VM is not ready yet.");
    return this.runner;
  }

  /* sessions: Security Lab / Investigator sandboxes driven step by step from ChainRivals */
  private async startSession(r: Running) {
    const runner = this.requireRunner();
    const spec = (r.job.spec as { sandbox: SandboxSpec }).sandbox;
    const sbx = await runner.create({ timeoutMs: Math.min(spec.timeoutMs || 600_000, 30 * 60_000), env: spec.env, egress: spec.egress || { mode: "deny-all" } });
    r.sandboxId = sbx.id;
    r.status = "running";
    await this.report(r.job.id, {
      status: "running",
      session: { workdir: sbx.workdir, egressEnforcement: sbx.egressEnforcement, backend: this.backendInfo?.id, isolation: this.backendInfo?.isolation, sandboxId: sbx.id },
    });
    this.changed();
  }

  enqueueOp(op: WireOp) {
    const r = this.running.get(op.jobId);
    if (!r) {
      void api.sendOpResults(this.cfg, [{ opId: op.id, ok: false, error: "That sandbox no longer exists on the machine (the agent restarted?)." }]).catch(() => undefined);
      return;
    }
    // Steps of one sandbox run strictly in order.
    r.ops = r.ops.then(() => this.runOp(r, op));
  }

  private async runOp(r: Running, op: WireOp) {
    let result: { opId: number; ok: boolean; result?: Record<string, unknown>; error?: string };
    try {
      const runner = this.requireRunner();
      if (!r.sandboxId) throw new Error("Sandbox not created.");
      const p = op.payload || {};
      if (op.op === "write_files") {
        await runner.writeFiles(r.sandboxId, Array.isArray(p.files) ? p.files : []);
        result = { opId: op.id, ok: true, result: {} };
      } else if (op.op === "exec") {
        const out = await runner.exec(r.sandboxId, { command: String(p.command || ""), cwd: p.cwd, env: p.env, timeoutMs: p.timeoutMs });
        result = { opId: op.id, ok: true, result: { ...out } };
      } else if (op.op === "set_egress") {
        await runner.setEgress(r.sandboxId, p.egress);
        result = { opId: op.id, ok: true, result: {} };
      } else {
        await runner.destroy(r.sandboxId);
        r.sandboxId = undefined;
        result = { opId: op.id, ok: true, result: {} };
        this.finish(r.job.id, "succeeded");
        void this.report(r.job.id, { status: "succeeded" });
      }
    } catch (e) {
      result = { opId: op.id, ok: false, error: (e as Error).message };
    }
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        await api.sendOpResults(this.cfg, [result]);
        return;
      } catch {
        await sleep(500 * 2 ** attempt);
      }
    }
  }

  /* commands and watchers */
  private async runOnce(r: Running, seen?: Set<string>): Promise<{ result: Record<string, unknown>; events: JobEvent[]; exitCode: number; durationMs: number }> {
    const runner = this.requireRunner();
    const spec = r.job.spec as CommandSpec;
    const secrets = loadSecrets();
    // An AI agent's task may read this machine's secrets only if a person approved it here.
    if (r.job.createdVia === "agent_api" && (spec.secretRefs || []).length && !r.approvedLocally && !this.cfg.allowSecretsForAgentTasks) {
      throw new Error("Agent tasks that use this machine's secrets must be approved on the machine. Set agent tasks to “ask every time” in ChainRivals → Compute.");
    }
    const prep = prepareCommand(spec, { secrets, shares: this.cfg.shares || {} });
    const sbx = await runner.create({ timeoutMs: prep.timeoutMs + 60_000, env: {}, egress: prep.egress });
    r.sandboxId = sbx.id;
    try {
      if (prep.files.length) await runner.writeFiles(sbx.id, prep.files);
      const out = await runner.exec(sbx.id, { command: spec.command, env: prep.env, timeoutMs: prep.timeoutMs });
      const clean = redactDeep(out, prep.usedSecrets);
      const events: JobEvent[] = [...prep.notes.map((m) => ({ type: "log" as const, data: { message: m } })), ...findingEvents(clean.stdout, seen)];
      if (sbx.egressEnforcement === "none" && prep.egress.mode !== "allow-all") {
        events.push({ type: "log", data: { message: "Note: this VM could not restrict outbound traffic for the command." } });
      }
      return { result: { ...shapeResult(clean, spec.resultPolicy), egressEnforcement: sbx.egressEnforcement, backend: this.backendInfo?.id }, events, exitCode: out.exitCode, durationMs: out.durationMs };
    } finally {
      await runner.destroy(sbx.id);
      r.sandboxId = undefined;
    }
  }

  private async runCommandJob(r: Running) {
    r.status = "running";
    this.changed();
    const { result, events, exitCode } = await this.runOnce(r);
    if (r.cancelled) return;
    const ok = exitCode === 0;
    await this.report(r.job.id, { status: ok ? "succeeded" : "failed", result, events, ...(ok ? {} : { error: `Exited with code ${exitCode}.` }) });
    this.finish(r.job.id, ok ? "succeeded" : "failed");
  }

  /** Slots in use: every job except watchers waiting for their next scan. */
  busy(): number {
    let n = 0;
    for (const r of this.running.values()) if (r.job.kind !== "watch" || r.ticking) n++;
    return n;
  }

  private async runWatcher(r: Running) {
    r.status = "watching";
    this.changed();
    const seen = new Set<string>();
    const interval = Math.max(30, r.job.intervalSeconds || 300) * 1000;
    const secrets = loadSecrets();
    while (!r.cancelled && !this.stopped) {
      const started = Date.now();
      r.ticking = true;
      try {
        const { result, events, exitCode, durationMs } = await this.runOnce(r, seen);
        if (r.cancelled) return;
        r.lastMessage = `last run ${new Date().toLocaleTimeString()} · exit ${exitCode} · ${events.filter((e) => e.type === "finding").length} new findings`;
        await this.report(r.job.id, { result, events, tick: { exitCode, durationMs } });
      } catch (e) {
        const msg = redact((e as Error).message, secrets);
        if (/is not set on this machine|is not shared on this machine/.test(msg)) throw e;
        r.lastMessage = `last run failed: ${msg}`;
        await this.report(r.job.id, { events: [{ type: "log", data: { level: "error", message: msg } }], tick: { exitCode: -1, durationMs: Date.now() - started } });
      } finally {
        r.ticking = false;
      }
      this.changed();
      const wait = Math.max(5_000, interval - (Date.now() - started));
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, wait);
        r.wake = () => {
          clearTimeout(t);
          resolve();
        };
      });
    }
  }

  /* ── what the dashboard and tray show ─────────────────────────────── */
  snapshot() {
    return {
      name: this.cfg.name,
      server: this.cfg.server,
      agentId: this.cfg.agentId,
      kind: this.cfg.kind,
      hostname: hostname(),
      state: this.state,
      message: this.stateMessage,
      localPaused: this.localPaused,
      serverPaused: this.settings?.paused ?? false,
      pausedReason: this.settings?.pausedReason || null,
      allowAgentTasks: this.settings?.allowAgentTasks ?? false,
      backend: this.backendInfo,
      backends: this.backends,
      egress: this.egress,
      shares: Object.keys(this.cfg.shares || {}),
      secrets: Object.keys(loadSecrets()),
      running: [...this.running.values()].map((r) => ({ id: r.job.id, name: r.job.name, kind: r.job.kind, status: r.status, startedAt: r.startedAt, lastMessage: r.lastMessage })),
      approvals: [...this.approvals.values()].map((a) => ({
        id: a.job.id,
        name: a.job.name,
        command: (a.job.spec as CommandSpec).command,
        egress: (a.job.spec as CommandSpec).egress,
        secretRefs: (a.job.spec as CommandSpec).secretRefs || [],
        shareRefs: (a.job.spec as CommandSpec).shareRefs || [],
        approvalMode: a.job.approvalMode || "machine",
        requestedAt: a.requestedAt,
      })),
      history: this.history.slice(0, 20),
    };
  }
}
