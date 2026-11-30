import { createHash, randomUUID } from "node:crypto";
import type { ExecResult, SandboxFile, SandboxProvider, SandboxProviderId, SandboxSession, SandboxSpec } from "../types";
import { capOutput } from "../types";

/**
 * Locci Box — long-lived microVMs with a persistent /workspace (https://box.locci.cloud).
 * Locci is built on microsandbox (libkrun), so "locci_self_hosted" is also the
 * self-hosted microVM option: deploy Locci (MIT) on a Linux host with KVM and
 * connect its URL here.
 *
 * REST box API (as used by the @locci/box 1.5.0 CLI, checked against Locci's server):
 *   GET    /health
 *   POST   /api/boxes                    { language?, name?, box_id? }  create / reattach (starts a stopped box)
 *   GET    /api/boxes                    the caller's boxes
 *   POST   /api/boxes/:id/exec           { command, timeout }  sh -c in /workspace; timeout in seconds
 *   PUT    /api/boxes/:id/files          { path, content, encoding: "utf8" | "base64" }
 *   POST   /api/boxes/:id/stop           stop, keep disk
 *   DELETE /api/boxes/:id                delete box and its /workspace
 * Every response is { success, data | error }.
 *
 * Warm pool: Locci boxes keep their disk between calls, so with pooling (default)
 * each customer (SandboxSpec.poolKey = org/user) gets ONE box, named from a hash
 * of the key, reused across runs. Foundry, solc builds and forge-std stay
 * installed; each run gets its own /workspace/runs/<uuid> directory, deleted
 * when the run ends. Boxes are never shared between customers. Locci stops an
 * idle box after ~15 min and starts it again (disk intact) on the next call.
 *
 * Egress: Locci boxes have open outbound internet with the host's networks
 * blocked, and no per-box firewall, so egressEnforcement is "none". The cloud
 * provider sets requiresRelay: the box only ever gets the read-only RPC relay URL.
 */
export interface LocciCredentials {
  apiKey: string;
  /** Default https://box.locci.cloud. Your own deployment for locci_self_hosted. */
  apiUrl?: string;
  /** Reuse one warm box per customer. Default true. */
  pool?: boolean;
  /** Root of the box's persistent disk. Default /workspace (Locci's workdir). */
  workspaceRoot?: string;
  /** Locci's exec ceiling (BOX_EXEC_MAX_SECONDS). Default 600. */
  maxExecSeconds?: number;
  fetchImpl?: typeof fetch;
}

export const LOCCI_DEFAULT_URL = "https://box.locci.cloud";
const MAX_WRITE_BYTES = 5 * 1024 * 1024;
const STALE_RUN_MINUTES = 90;

interface Envelope<T> {
  success: boolean;
  data?: T;
  error?: string;
  retry_after?: number;
}
interface WireBox {
  box_id: string;
  status: "running" | "stopped";
  name?: string | null;
  last_used_at?: string;
}
interface WireExec {
  exit_code: number;
  stdout: string;
  stderr: string;
  duration_ms: number;
  timed_out: boolean;
  truncated?: boolean;
}

export class LocciApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = "LocciApiError";
  }
}

function q(s: string) {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

function baseUrl(creds: LocciCredentials) {
  return (creds.apiUrl || LOCCI_DEFAULT_URL).replace(/\/$/, "");
}

async function call<T>(creds: LocciCredentials, method: string, path: string, body?: unknown, timeoutMs = 30_000): Promise<T> {
  const f = creds.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await f(`${baseUrl(creds)}${path}`, {
      method,
      headers: { Authorization: `Bearer ${creds.apiKey}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error: any) {
    throw new LocciApiError(`Locci unreachable (${method} ${path}): ${error?.message || error}`, 0);
  }
  const data = (await res.json().catch(() => ({}))) as Envelope<T>;
  if (!res.ok || !data.success) {
    const status = res.ok ? 500 : res.status;
    const msg =
      status === 401 || status === 403
        ? "Locci rejected the API key."
        : status === 503
          ? data.error || "Locci has no capacity for another box right now."
          : data.error || `Locci HTTP ${status}`;
    throw new LocciApiError(msg, status, data.retry_after);
  }
  return data.data as T;
}

/** Box name for a customer's pooled box. A hash, so org/user ids never reach Locci. */
export function locciPoolBoxName(poolKey: string): string {
  return `cr-pool-${createHash("sha256").update(`chainrivals:${poolKey}`).digest("hex").slice(0, 24)}`;
}

/** Builds the shell line Locci runs: cd, env, then bash -c (Locci itself runs sh -c in /workspace). */
export function locciCommand(command: string, cwd: string, env: Record<string, string> = {}): string {
  const assigns = Object.entries(env).map(([k, v]) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw new Error(`Invalid env var name: ${k}`);
    return `${k}=${q(v)}`;
  });
  return `cd ${q(cwd)} && ${assigns.length ? `env ${assigns.join(" ")} ` : ""}bash -c ${q(command)}`;
}

export function locciProvider(
  creds: LocciCredentials,
  id: Extract<SandboxProviderId, "locci" | "locci_self_hosted"> = "locci",
  name = id === "locci" ? "Locci Box" : "Locci Box (self-hosted)",
): SandboxProvider {
  const root = (creds.workspaceRoot || "/workspace").replace(/\/$/, "");
  const maxExec = creds.maxExecSeconds ?? 600;
  const pooling = creds.pool !== false;

  return {
    id,
    name,
    egressEnforcement: "none",
    requiresRelay: id === "locci",
    async create(spec: SandboxSpec): Promise<SandboxSession> {
      const pooled = pooling && Boolean(spec.poolKey);
      let box: WireBox | null = null;
      let reused = false;

      if (pooled) {
        const boxName = locciPoolBoxName(spec.poolKey!);
        const mine = (await call<WireBox[]>(creds, "GET", "/api/boxes")).filter((b) => b.name === boxName);
        mine.sort((a, b) => (a.status === b.status ? String(b.last_used_at).localeCompare(String(a.last_used_at)) : a.status === "running" ? -1 : 1));
        for (const candidate of mine) {
          try {
            box = await call<WireBox>(creds, "POST", "/api/boxes", { box_id: candidate.box_id }, 120_000);
            reused = true;
            break;
          } catch (error) {
            if (!(error instanceof LocciApiError) || error.status !== 404) throw error;
          }
        }
        if (!box) box = await call<WireBox>(creds, "POST", "/api/boxes", { name: boxName }, 180_000);
      } else {
        const runName = `cr-run-${(spec.labels?.run || randomUUID()).replace(/[^A-Za-z0-9-]/g, "").slice(0, 40)}`;
        box = await call<WireBox>(creds, "POST", "/api/boxes", { name: runName }, 180_000);
      }

      const boxId = box.box_id;
      const bid = encodeURIComponent(boxId);
      const workdir = `${root}/runs/${randomUUID()}`;
      const cacheDir = `${root}/.cr-cache`;
      const baseEnv = spec.env || {};
      const abs = (p: string) => (p.startsWith("/") ? p : `${workdir}/${p}`);

      const rawExec = async (command: string, cwd: string, env: Record<string, string>, timeoutSec: number): Promise<WireExec> =>
        call<WireExec>(creds, "POST", `/api/boxes/${bid}/exec`, { command: locciCommand(command, cwd, env), timeout: timeoutSec }, (timeoutSec + 45) * 1000);

      // Fresh run directory; sweep run dirs a crashed run left behind.
      const prep = await rawExec(
        `mkdir -p ${q(workdir)} ${q(cacheDir)} && find ${q(`${root}/runs`)} -mindepth 1 -maxdepth 1 -type d -mmin +${STALE_RUN_MINUTES} -exec rm -rf {} + 2>/dev/null; true`,
        root,
        {},
        60,
      );
      if (prep.exit_code !== 0) throw new LocciApiError(`Locci box setup failed: ${prep.stderr || prep.stdout}`, 500);

      return {
        id: boxId,
        providerId: id,
        workdir,
        egressEnforcement: "none",
        reused,
        cacheDir: pooled ? cacheDir : undefined,
        egressNote:
          "Egress: Locci boxes have open outbound internet (host networks blocked) and no per-box firewall yet; the box only gets the read-only RPC relay URL, so no RPC key enters it.",
        async writeFiles(files: SandboxFile[]) {
          for (const f of files) {
            const bytes = Buffer.from(f.content, "utf8");
            if (bytes.length > MAX_WRITE_BYTES) throw new Error(`${f.path} is larger than Locci's 5 MiB file limit.`);
            await call(creds, "PUT", `/api/boxes/${bid}/files`, { path: abs(f.path), content: bytes.toString("base64"), encoding: "base64" }, 60_000);
          }
          const modes = files.filter((f) => f.mode !== undefined);
          if (modes.length) {
            const r = await rawExec(modes.map((f) => `chmod ${(f.mode! & 0o7777).toString(8)} ${q(abs(f.path))}`).join(" && "), workdir, {}, 60);
            if (r.exit_code !== 0) throw new Error(`chmod failed: ${r.stderr}`);
          }
        },
        async exec(command, opts = {}): Promise<ExecResult> {
          const started = Date.now();
          const timeoutSec = Math.min(maxExec, Math.max(1, Math.ceil((opts.timeoutMs ?? maxExec * 1000) / 1000)));
          try {
            const r = await rawExec(command, opts.cwd ? abs(opts.cwd) : workdir, { ...baseEnv, ...(opts.env || {}) }, timeoutSec);
            return {
              exitCode: r.exit_code,
              stdout: capOutput(r.stdout),
              stderr: capOutput(r.stderr),
              durationMs: r.duration_ms ?? Date.now() - started,
              timedOut: r.timed_out || undefined,
            };
          } catch (error: any) {
            const timedOut = error?.name === "TimeoutError";
            return { exitCode: timedOut ? 124 : 125, stdout: "", stderr: String(error?.message || error), durationMs: Date.now() - started, timedOut };
          }
        },
        async destroy() {
          if (pooled) {
            // Keep the warm box (Locci idle-stops it); drop only this run's files.
            await rawExec(`rm -rf ${q(workdir)}`, root, {}, 60).catch(() => undefined);
          } else {
            await call(creds, "DELETE", `/api/boxes/${bid}`).catch(() => undefined);
          }
        },
      };
    },
  };
}

export async function locciHealth(creds: LocciCredentials): Promise<{ ok: boolean; message: string }> {
  try {
    const f = creds.fetchImpl ?? fetch;
    const h = await f(`${baseUrl(creds)}/health`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!h || !h.ok) return { ok: false, message: `Locci at ${baseUrl(creds)} is unreachable.` };
    const boxes = await call<WireBox[]>(creds, "GET", "/api/boxes", undefined, 15_000);
    const pool = boxes.filter((b) => b.name?.startsWith("cr-pool-")).length;
    return { ok: true, message: `Locci API key accepted · ${boxes.length} box(es), ${pool} warm ChainRivals pool box(es).` };
  } catch (error: any) {
    return { ok: false, message: error?.message || "Locci health check failed." };
  }
}
