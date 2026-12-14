import type { EgressEnforcement, EgressPolicy, ExecResult, SandboxFile } from "./protocol";

/** Client for the ChainRivals Runner (runner/server.mjs) running inside the agent's VM. */
export class RunnerClient {
  constructor(readonly url: string, private readonly token: string) {}

  private async call<T>(method: string, path: string, body?: unknown, timeoutMs = 60_000): Promise<T> {
    const res = await fetch(`${this.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || `Runner ${res.status}`);
    return data as T;
  }

  health() {
    return this.call<{ ok: boolean; version: string; forge?: string | null; egressEnforcement?: EgressEnforcement; isolation?: string; active?: number; capacity?: number }>("GET", "/v1/health", undefined, 5_000);
  }
  create(spec: { timeoutMs: number; env?: Record<string, string>; egress: EgressPolicy }) {
    return this.call<{ id: string; workdir: string; egressEnforcement: EgressEnforcement }>("POST", "/v1/sandboxes", spec);
  }
  writeFiles(id: string, files: SandboxFile[]) {
    return this.call<{ ok: boolean }>("PUT", `/v1/sandboxes/${id}/files`, { files }, 120_000);
  }
  exec(id: string, body: { command: string; cwd?: string; env?: Record<string, string>; timeoutMs?: number }) {
    return this.call<ExecResult>("POST", `/v1/sandboxes/${id}/exec`, body, (body.timeoutMs || 600_000) + 30_000);
  }
  setEgress(id: string, egress: EgressPolicy) {
    return this.call<{ ok: boolean }>("PUT", `/v1/sandboxes/${id}/egress`, { egress });
  }
  destroy(id: string) {
    return this.call<{ ok: boolean }>("DELETE", `/v1/sandboxes/${id}`).catch(() => ({ ok: false }));
  }
}
