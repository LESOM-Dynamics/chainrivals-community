import { randomUUID } from "node:crypto";
import type { ExecResult, SandboxFile, SandboxProvider, SandboxSession, SandboxSpec } from "../types";
import { capOutput } from "../types";

/**
 * Dock (usedock.io) — EXPERIMENTAL, Community self-hosters only.
 *
 * Dock gives each agent its own microVM (Firecracker or gVisor on an enrolled host, QEMU locally),
 * driven by a self-hosted control plane (`dock/deploy/self-host`, AGPL-3.0). Dock is pre-release:
 * its API may change, and this adapter is not used by ChainRivals Cloud.
 *
 * Control-plane API v1 (JSON envelope { ok, data } / { ok: false, code, message }):
 *   POST   /v1/docks                 { workspaceId, name, image, cpus, ttlSeconds, environment? } -> Dock
 *   GET    /v1/docks/:id             -> Dock (state: provisioning … ready | idle | running | error …)
 *   POST   /v1/docks/:id/exec        { command, cwd, env, timeoutSeconds } -> { exitCode, stdout, stderr, durationMs, truncated }
 *   DELETE /v1/docks/:id             header x-confirm-delete: <id>
 *
 * Egress: Dock leaves outbound internet open by default (private ranges blocked). A saved Dock
 * environment can carry an HTTPS allowlist, but ChainRivals can't verify it, so egress is
 * reported as unenforced and runs only use the read-only RPC relay.
 */
export interface DockCredentials {
  /** Control-plane URL, e.g. http://localhost:8088 (self-host) */
  url: string;
  apiKey: string;
  workspaceId: string;
  /** Dockyard image; defaults to Dock's ubuntu-24.04. */
  image?: string;
  /** Saved Dock environment to apply (e.g. one with an egress allowlist). */
  environment?: string;
}

const WORKDIR = "/home/user/work/chainrivals";
/** Dock rejects commands over 64 KiB; keep headroom for the wrapper. */
const MAX_COMMAND_BYTES = 60_000;
const MAX_EXEC_SECONDS = 600;
const READY_STATES = new Set(["ready", "idle", "running"]);
const FAILED_STATES = new Set(["error", "archived", "archiving", "unreachable"]);

export const DOCK_EXPERIMENTAL_NOTE =
  "Dock is experimental: pre-release, AGPL-3.0, maintained by a small team. Use it for testing, not for evidence you rely on.";

class DockApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function call<T>(
  creds: DockCredentials,
  method: string,
  path: string,
  body?: unknown,
  opts: { timeoutMs?: number; headers?: Record<string, string> } = {},
): Promise<T> {
  const res = await fetch(`${creds.url.replace(/\/+$/, "")}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${creds.apiKey}`,
      Accept: "application/json",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...opts.headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
  });
  const text = await res.text();
  let envelope: { ok?: boolean; data?: unknown; code?: unknown; message?: unknown } | undefined;
  try {
    envelope = text ? JSON.parse(text) : undefined;
  } catch {
    envelope = undefined;
  }
  if (!res.ok || envelope?.ok === false) {
    const code = typeof envelope?.code === "string" ? envelope.code : `http_${res.status}`;
    const message = typeof envelope?.message === "string" ? envelope.message : res.statusText || `HTTP ${res.status}`;
    throw new DockApiError(code, `Dock: ${message}`, res.status);
  }
  if (envelope?.ok !== true) throw new DockApiError("invalid_response", "Dock: response is not a Dock API envelope", res.status);
  return envelope.data as T;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Single-quote for sh. */
export function shq(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Resolve a sandbox-relative path; refuses absolute paths and `..` so files stay in the workdir. */
export function dockPath(workdir: string, rel: string): string {
  const clean = rel.replace(/\\/g, "/").replace(/^\.\/+/, "");
  if (!clean || clean.startsWith("/") || clean.split("/").some((seg) => seg === "..")) {
    throw new Error(`Refusing sandbox path outside the workdir: ${rel}`);
  }
  return `${workdir}/${clean}`;
}

/**
 * Shell commands that write `files` (base64, chunked) under `workdir`, batched so each
 * command stays under Dock's exec size limit.
 */
export function dockWriteCommands(workdir: string, files: SandboxFile[], maxBytes = MAX_COMMAND_BYTES): string[] {
  const steps: string[] = [];
  const chunkSize = maxBytes - 2_000;
  for (const file of files) {
    const target = dockPath(workdir, file.path);
    const tmp = `${target}.cr-b64`;
    const dir = target.slice(0, target.lastIndexOf("/"));
    const b64 = Buffer.from(file.content, "utf8").toString("base64");
    steps.push(`mkdir -p ${shq(dir)} && : > ${shq(tmp)}`);
    for (let i = 0; i < b64.length; i += chunkSize) {
      steps.push(`printf %s ${shq(b64.slice(i, i + chunkSize))} >> ${shq(tmp)}`);
    }
    const mode = file.mode ? ` && chmod ${(file.mode & 0o777).toString(8)} ${shq(target)}` : "";
    steps.push(`base64 -d ${shq(tmp)} > ${shq(target)} && rm -f ${shq(tmp)}${mode}`);
  }
  // Pack steps into as few commands as fit.
  const commands: string[] = [];
  let current = "set -e";
  for (const step of steps) {
    if (current.length + step.length + 1 > maxBytes) {
      commands.push(current);
      current = "set -e";
    }
    current += `\n${step}`;
  }
  if (current !== "set -e") commands.push(current);
  return commands;
}

function dockName(spec: SandboxSpec): string {
  const run = (spec.labels?.run || randomUUID()).toLowerCase().replace(/[^a-z0-9-]/g, "-");
  return `cr-${run}`.slice(0, 63);
}

export function dockProvider(creds: DockCredentials): SandboxProvider {
  return {
    id: "dock",
    name: "Dock (experimental)",
    egressEnforcement: "none",
    async create(spec: SandboxSpec): Promise<SandboxSession> {
      const created = await call<{ id: string; state: string }>(
        creds,
        "POST",
        "/v1/docks",
        {
          workspaceId: creds.workspaceId,
          name: dockName(spec),
          image: creds.image || undefined,
          cpus: spec.vcpus,
          // Auto-stop shortly after the run window; destroy() deletes it anyway.
          ttlSeconds: Math.max(60, Math.ceil(spec.timeoutMs / 1000) + 60),
          ...(creds.environment ? { environment: creds.environment } : {}),
        },
        { headers: { "Idempotency-Key": randomUUID() } },
      );
      const sid = encodeURIComponent(created.id);
      const destroy = async () => {
        await call(creds, "DELETE", `/v1/docks/${sid}`, undefined, { headers: { "x-confirm-delete": created.id } }).catch(
          () => undefined,
        );
      };

      // Wait for the machine to be ready (provisioning can take a while on a cold host).
      const deadline = Date.now() + Math.min(spec.timeoutMs, 180_000);
      let state = created.state;
      while (!READY_STATES.has(state)) {
        if (FAILED_STATES.has(state) || Date.now() > deadline) {
          await destroy();
          throw new Error(`Dock machine did not become ready (state: ${state}).`);
        }
        await sleep(1_500);
        state = (await call<{ state: string }>(creds, "GET", `/v1/docks/${sid}`)).state;
      }

      const exec = async (command: string, opts: { cwd?: string; env?: Record<string, string>; timeoutMs?: number } = {}): Promise<ExecResult> => {
        const started = Date.now();
        if (Buffer.byteLength(command, "utf8") > 64 * 1024) {
          return { exitCode: 125, stdout: "", stderr: "Dock: command exceeds 64 KiB.", durationMs: 0 };
        }
        const timeoutSeconds = Math.max(1, Math.min(MAX_EXEC_SECONDS, Math.ceil((opts.timeoutMs ?? 300_000) / 1000)));
        const cwd = !opts.cwd ? WORKDIR : opts.cwd.startsWith("/") ? opts.cwd : dockPath(WORKDIR, opts.cwd);
        try {
          const r = await call<ExecResult & { truncated?: boolean; timedOut?: boolean }>(
            creds,
            "POST",
            `/v1/docks/${sid}/exec`,
            // Env goes per call: Dock never stores it on the machine.
            { command, cwd, env: { ...spec.env, ...opts.env }, timeoutSeconds },
            { timeoutMs: timeoutSeconds * 1000 + 30_000 },
          );
          const stdout = r.truncated ? `${r.stdout}\n…[Dock truncated output]` : r.stdout;
          return {
            exitCode: r.exitCode,
            stdout: capOutput(stdout),
            stderr: capOutput(r.stderr),
            durationMs: r.durationMs ?? Date.now() - started,
            timedOut: r.timedOut === true || r.exitCode === 124,
          };
        } catch (error: any) {
          return { exitCode: 125, stdout: "", stderr: String(error?.message || error), durationMs: Date.now() - started };
        }
      };

      const mk = await exec(`mkdir -p ${shq(WORKDIR)}`, { cwd: "/" });
      if (mk.exitCode !== 0) {
        await destroy();
        throw new Error(`Dock: could not prepare workdir: ${mk.stderr.trim()}`);
      }

      return {
        id: created.id,
        providerId: "dock",
        workdir: WORKDIR,
        egressEnforcement: "none",
        egressNote:
          "Dock leaves outbound internet open (private ranges blocked) and ChainRivals can't verify a Dock egress allowlist, so egress is unenforced. Experimental provider.",
        async writeFiles(files: SandboxFile[]) {
          for (const command of dockWriteCommands(WORKDIR, files)) {
            const r = await exec(command, { cwd: WORKDIR, timeoutMs: 60_000 });
            if (r.exitCode !== 0) throw new Error(`Dock: writing files failed: ${r.stderr.trim() || `exit ${r.exitCode}`}`);
          }
        },
        exec,
        destroy,
      };
    },
  };
}

export async function dockHealth(creds: DockCredentials): Promise<{ ok: boolean; message: string }> {
  try {
    await call(creds, "GET", "/v1/docks", undefined, { timeoutMs: 15_000 });
    return { ok: true, message: "Dock control plane reachable · experimental provider (egress unenforced)" };
  } catch (error: any) {
    return { ok: false, message: error?.message || "Dock unreachable." };
  }
}
