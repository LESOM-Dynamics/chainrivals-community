import { spawn, type ChildProcess } from "node:child_process";
import type { AgentConfig } from "../config";
import type { BackendInfo } from "../protocol";
// Embedded at build time: the runner that executes sandboxes inside the VM, and the VM setup script.
import runnerSource from "../../../runner/server.mjs" with { type: "text" };
import bootstrapScript from "../vm/bootstrap.sh" with { type: "text" };

export { runnerSource, bootstrapScript };

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Run a program to completion (no shell). `input` is written to stdin. */
export function run(cmd: string, args: string[], opts: { input?: string; timeoutMs?: number; env?: Record<string, string>; encoding?: "utf8" | "utf16le" } = {}): Promise<RunResult> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawn(cmd, args, { env: { ...process.env, ...(opts.env || {}) }, windowsHide: true });
    } catch (e) {
      return resolve({ code: 127, stdout: "", stderr: (e as Error).message });
    }
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout?.on("data", (c) => out.push(c));
    child.stderr?.on("data", (c) => err.push(c));
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            /* gone */
          }
        }, opts.timeoutMs)
      : null;
    child.on("error", (e) => {
      if (timer) clearTimeout(timer);
      resolve({ code: 127, stdout: "", stderr: e.message });
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      const dec = (b: Buffer[]) => decode(Buffer.concat(b), opts.encoding);
      resolve({ code: code ?? 1, stdout: dec(out), stderr: dec(err) });
    });
    if (opts.input != null) child.stdin?.end(opts.input);
    else child.stdin?.end();
  });
}

/** wsl.exe prints UTF-16LE for its own messages; detect it instead of trusting a flag. */
export function decode(buf: Buffer, hint?: "utf8" | "utf16le"): string {
  if (hint === "utf16le" || (buf.length >= 4 && buf[1] === 0 && buf[3] === 0)) return buf.toString("utf16le").replace(/\u0000/g, "");
  return buf.toString("utf8");
}

export interface RunnerEndpoint {
  url: string;
  token: string;
}

export interface StartContext {
  cfg: AgentConfig;
  progress: (message: string) => void;
}

export interface Backend {
  id: "wsl2" | "lima" | "docker" | "process";
  /** What this machine offers. Cheap; called on every start and by `doctor`. */
  detect(): Promise<BackendInfo>;
  /** Create (first time) / start the VM, provision it, start the runner; resolves when the runner answers. */
  start(ctx: StartContext): Promise<RunnerEndpoint>;
  /** Stop the runner and the VM (keeps the VM for next time). */
  stop(): Promise<void>;
  /** Delete the VM entirely (`chainrivals-agent vm reset`). */
  reset(): Promise<void>;
}

/** Environment for the runner inside the VM. */
export function runnerEnv(cfg: AgentConfig, opts: { egress?: boolean } = {}) {
  return {
    RUNNER_TOKEN: cfg.runnerToken,
    PORT: String(cfg.runnerPort),
    SANDBOX_ROOT: "/var/lib/chainrivals/sandboxes",
    FORGE_STD_DIR: "/opt/forge-std",
    SVM_SEED_DIR: "/opt/svm",
    RUNNER_MAX_SANDBOXES: String(Math.max(2, (cfg.vmCpus || 2) * 2)),
    ...(opts.egress === false ? {} : { RUNNER_EGRESS_MODE: "iptables" }),
  };
}

export function envArgs(env: Record<string, string>): string[] {
  return Object.entries(env).map(([k, v]) => `${k}=${v}`);
}

/** Poll the runner's health endpoint until it answers. */
export async function waitForRunner(url: string, token: string, timeoutMs: number, isAlive: () => boolean = () => true): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError = "";
  while (Date.now() < deadline) {
    if (!isAlive()) throw new Error(`The runner process exited before it was ready. ${lastError}`.trim());
    try {
      const res = await fetch(`${url}/v1/health`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(3000) });
      if (res.ok) {
        const body: any = await res.json();
        if (body?.ok && "egressEnforcement" in body) return;
      }
      lastError = `health ${res.status}`;
    } catch (e) {
      lastError = (e as Error).message;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`The runner in the VM did not answer within ${Math.round(timeoutMs / 1000)} s (${lastError}).`);
}

/** Keep a long-running child (the runner) attached to the agent; logs go through `onLine`. */
export function spawnAttached(cmd: string, args: string[], onLine: (line: string) => void, opts: { input?: string } = {}): ChildProcess {
  const child = spawn(cmd, args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  const pipe = (stream: NodeJS.ReadableStream | null) => {
    let buf = "";
    stream?.on("data", (c: Buffer) => {
      buf += decode(c);
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) onLine(line);
      }
    });
  };
  pipe(child.stdout);
  pipe(child.stderr);
  if (opts.input != null) child.stdin?.end(opts.input);
  return child;
}
