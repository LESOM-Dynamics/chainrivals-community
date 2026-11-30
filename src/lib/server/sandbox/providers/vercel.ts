import type { EgressPolicy, ExecResult, SandboxFile, SandboxProvider, SandboxSession, SandboxSpec } from "../types";
import { capOutput } from "../types";

export interface VercelSandboxCredentials {
  token: string;
  teamId: string;
  projectId: string;
}

const WORKDIR = "/vercel/sandbox";

/** Vercel Sandbox network policy: domain allowlist, updatable at runtime. */
export function toVercelPolicy(policy: EgressPolicy): "allow-all" | "deny-all" | { allow: string[] } {
  if (policy.mode === "allow-all") return "allow-all";
  if (policy.mode === "deny-all") return "deny-all";
  return { allow: policy.domains };
}

function resolvePath(p: string) {
  return p.startsWith("/") ? p : `${WORKDIR}/${p}`;
}

/** Vercel Sandbox (Firecracker microVMs) via @vercel/sandbox. */
export function vercelSandboxProvider(creds: VercelSandboxCredentials): SandboxProvider {
  return {
    id: "vercel_sandbox",
    name: "Vercel Sandbox",
    egressEnforcement: "dynamic",
    async create(spec: SandboxSpec): Promise<SandboxSession> {
      const { Sandbox } = await import("@vercel/sandbox");
      const sandbox: any = await Sandbox.create({
        token: creds.token,
        teamId: creds.teamId,
        projectId: creds.projectId,
        timeout: spec.timeoutMs,
        resources: { vcpus: spec.vcpus ?? 2 },
        networkPolicy: toVercelPolicy(spec.egress),
        env: spec.env,
      } as any);

      return {
        id: String(sandbox.sandboxId ?? sandbox.name ?? "vercel"),
        providerId: "vercel_sandbox",
        workdir: WORKDIR,
        egressEnforcement: "dynamic",
        async writeFiles(files: SandboxFile[]) {
          await sandbox.writeFiles(files.map((f) => ({ path: resolvePath(f.path), content: f.content, mode: f.mode })));
        },
        async exec(command, opts = {}): Promise<ExecResult> {
          const started = Date.now();
          try {
            const done = await sandbox.runCommand({
              cmd: "bash",
              args: ["-c", command],
              cwd: opts.cwd ? resolvePath(opts.cwd) : WORKDIR,
              env: opts.env,
              ...(opts.timeoutMs ? { signal: AbortSignal.timeout(opts.timeoutMs) } : {}),
            });
            const [stdout, stderr] = await Promise.all([done.stdout(), done.stderr()]);
            return { exitCode: done.exitCode ?? 1, stdout: capOutput(stdout), stderr: capOutput(stderr), durationMs: Date.now() - started };
          } catch (error: any) {
            const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
            return { exitCode: 124, stdout: "", stderr: String(error?.message || error), durationMs: Date.now() - started, timedOut };
          }
        },
        async setEgress(policy) {
          await sandbox.update({ networkPolicy: toVercelPolicy(policy) });
        },
        async destroy() {
          await sandbox.stop().catch(() => undefined);
        },
      };
    },
  };
}

/** Cheap credential check: list sandboxes for the project. */
export async function vercelSandboxHealth(creds: VercelSandboxCredentials): Promise<{ ok: boolean; message: string }> {
  const url = new URL("https://api.vercel.com/v3/sandboxes");
  url.searchParams.set("projectId", creds.projectId);
  url.searchParams.set("teamId", creds.teamId);
  url.searchParams.set("limit", "1");
  const res = await fetch(url, { headers: { Authorization: `Bearer ${creds.token}` }, signal: AbortSignal.timeout(15_000) });
  if (res.ok) return { ok: true, message: "Vercel Sandbox API reachable for this project." };
  const body = await res.json().catch(() => ({}));
  return { ok: false, message: body?.error?.message || `Vercel API HTTP ${res.status}` };
}
