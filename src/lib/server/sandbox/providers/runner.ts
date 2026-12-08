import type { ExecResult, SandboxFile, SandboxProvider, SandboxProviderId, SandboxSession, SandboxSpec } from "../types";
import { capOutput } from "../types";

/**
 * ChainRivals Runner — the open-source sandbox service in /runner.
 * Deploy it on Railway, Fly.io, Render, a VPS or docker compose and connect it
 * with a URL + token. Protocol v1:
 *   GET    /v1/health
 *   POST   /v1/sandboxes                 { timeoutMs, env, egress, labels } -> { id, workdir, egressEnforcement }
 *   PUT    /v1/sandboxes/:id/files       { files: [{ path, content, mode? }] }
 *   POST   /v1/sandboxes/:id/exec        { command, cwd?, env?, timeoutMs? } -> ExecResult
 *   PUT    /v1/sandboxes/:id/egress      { egress }
 *   DELETE /v1/sandboxes/:id
 */
export interface RunnerCredentials {
  url: string;
  token: string;
}

async function call<T>(creds: RunnerCredentials, method: string, path: string, body?: unknown, timeoutMs = 60_000): Promise<T> {
  const res = await fetch(`${creds.url.replace(/\/$/, "")}${path}`, {
    method,
    headers: { Authorization: `Bearer ${creds.token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Runner HTTP ${res.status}`);
  return data as T;
}

export function runnerProvider(creds: RunnerCredentials, id: SandboxProviderId = "chainrivals_runner", name = "ChainRivals Runner"): SandboxProvider {
  return {
    id,
    name,
    // Updated per session from what the runner reports.
    egressEnforcement: "none",
    egressDecidedAtCreate: true,
    async create(spec: SandboxSpec): Promise<SandboxSession> {
      const created = await call<{ id: string; workdir: string; egressEnforcement?: SandboxSession["egressEnforcement"] }>(
        creds,
        "POST",
        "/v1/sandboxes",
        { timeoutMs: spec.timeoutMs, env: spec.env, egress: spec.egress, labels: spec.labels },
      );
      const sid = encodeURIComponent(created.id);
      const enforcement = created.egressEnforcement || "none";
      return {
        id: created.id,
        providerId: id,
        workdir: created.workdir,
        egressEnforcement: enforcement,
        async writeFiles(files: SandboxFile[]) {
          await call(creds, "PUT", `/v1/sandboxes/${sid}/files`, { files });
        },
        async exec(command, opts = {}): Promise<ExecResult> {
          const started = Date.now();
          try {
            const r = await call<ExecResult>(
              creds,
              "POST",
              `/v1/sandboxes/${sid}/exec`,
              { command, cwd: opts.cwd, env: opts.env, timeoutMs: opts.timeoutMs },
              (opts.timeoutMs ?? 300_000) + 15_000,
            );
            return { ...r, stdout: capOutput(r.stdout), stderr: capOutput(r.stderr) };
          } catch (error: any) {
            return { exitCode: 125, stdout: "", stderr: String(error?.message || error), durationMs: Date.now() - started };
          }
        },
        ...(enforcement === "dynamic"
          ? {
              async setEgress(policy) {
                await call(creds, "PUT", `/v1/sandboxes/${sid}/egress`, { egress: policy });
              },
            }
          : {}),
        async destroy() {
          await call(creds, "DELETE", `/v1/sandboxes/${sid}`).catch(() => undefined);
        },
      };
    },
  };
}

export async function runnerHealth(creds: RunnerCredentials): Promise<{ ok: boolean; message: string }> {
  try {
    const h = await call<{ ok: boolean; version?: string; forge?: string; egressEnforcement?: string }>(creds, "GET", "/v1/health", undefined, 15_000);
    if (!h.ok) return { ok: false, message: "Runner reported unhealthy." };
    return {
      ok: true,
      message: `Runner ${h.version || ""} reachable${h.forge ? ` · ${h.forge}` : ""}${h.egressEnforcement ? ` · egress: ${h.egressEnforcement}` : ""}`.trim(),
    };
  } catch (error: any) {
    return { ok: false, message: error?.message || "Runner unreachable." };
  }
}
