import type { AgentConfig } from "./config";
import type { JobUpdate, PollResponse, BackendInfo, EgressEnforcement } from "./protocol";
import { PROTOCOL, VERSION } from "./protocol";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function call<T>(server: string, path: string, body: unknown, opts: { token?: string; timeoutMs?: number } = {}): Promise<T> {
  const res = await fetch(`${server.replace(/\/+$/, "")}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "user-agent": `chainrivals-agent/${VERSION}`,
      ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
    },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) throw new ApiError(data?.error || `ChainRivals answered ${res.status}${text && !data ? `: ${text.slice(0, 200)}` : ""}`, res.status);
  return data as T;
}

export interface RegisterResult { agentId: string; token: string; orgId: string | null; kind: "desktop" | "server" | "hosted" }

export function register(server: string, input: { code?: string; poolToken?: string; name: string; kind: string; platform: string; arch: string; hostname: string }) {
  return call<RegisterResult>(server, "/api/compute/agent/register", { ...input, version: VERSION });
}

export interface PollInput {
  state: "starting" | "ready" | "error" | "paused";
  stateMessage?: string;
  backends: BackendInfo[];
  activeBackend: string | null;
  egress: EgressEnforcement | null;
  running: string[];
  /** Slots in use now (watchers between scans do not count). */
  busy: number;
  free: number;
  waitMs: number;
  capacity: number;
}

export function poll(cfg: AgentConfig, input: PollInput) {
  return call<PollResponse>(cfg.server, "/api/compute/agent/poll", { ...input, version: VERSION, protocol: PROTOCOL }, { token: cfg.token, timeoutMs: input.waitMs + 25_000 });
}

export function sendOpResults(cfg: AgentConfig, results: Array<{ opId: number; ok: boolean; result?: Record<string, unknown>; error?: string }>) {
  return call<{ applied: number }>(cfg.server, "/api/compute/agent/ops", { results }, { token: cfg.token });
}

export function updateJob(cfg: AgentConfig, jobId: string, update: JobUpdate) {
  return call<{ ok: boolean; status: string }>(cfg.server, `/api/compute/agent/jobs/${encodeURIComponent(jobId)}`, update, { token: cfg.token });
}
