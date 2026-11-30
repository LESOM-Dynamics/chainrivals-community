import type { EgressPolicy, ExecResult, SandboxFile, SandboxProvider, SandboxSession, SandboxSpec } from "../types";
import { capOutput } from "../types";

export interface E2BCredentials {
  apiKey: string;
  /** Optional custom template (e.g. one with Foundry pre-installed). */
  template?: string;
}

const ALL = "0.0.0.0/0";
const WORKDIR = "/home/user/work";

/** E2B network: deny all, then allow listed domains (allow entries take precedence). */
export function toE2BNetwork(policy: EgressPolicy): { allowOut?: string[]; denyOut?: string[] } {
  if (policy.mode === "allow-all") return { allowOut: [ALL], denyOut: [] };
  if (policy.mode === "deny-all") return { allowOut: [], denyOut: [ALL] };
  return { allowOut: policy.domains, denyOut: [ALL] };
}

function resolvePath(p: string) {
  return p.startsWith("/") ? p : `${WORKDIR}/${p}`;
}

/** E2B Firecracker sandboxes via the `e2b` SDK. */
export function e2bProvider(creds: E2BCredentials): SandboxProvider {
  return {
    id: "e2b",
    name: "E2B",
    egressEnforcement: "dynamic",
    async create(spec: SandboxSpec): Promise<SandboxSession> {
      const { Sandbox } = await import("e2b");
      const opts: any = {
        apiKey: creds.apiKey,
        timeoutMs: spec.timeoutMs,
        envs: spec.env,
        metadata: spec.labels,
        network: toE2BNetwork(spec.egress),
      };
      const sandbox: any = creds.template ? await Sandbox.create(creds.template, opts) : await Sandbox.create(opts);
      await sandbox.commands.run(`mkdir -p ${WORKDIR}`);

      return {
        id: String(sandbox.sandboxId),
        providerId: "e2b",
        workdir: WORKDIR,
        egressEnforcement: "dynamic",
        async writeFiles(files: SandboxFile[]) {
          await sandbox.files.write(files.map((f) => ({ path: resolvePath(f.path), data: f.content })));
        },
        async exec(command, opts = {}): Promise<ExecResult> {
          const started = Date.now();
          try {
            const r = await sandbox.commands.run(command, {
              cwd: opts.cwd ? resolvePath(opts.cwd) : WORKDIR,
              envs: opts.env,
              timeoutMs: opts.timeoutMs ?? 0,
            });
            return { exitCode: r.exitCode ?? 0, stdout: capOutput(r.stdout), stderr: capOutput(r.stderr), durationMs: Date.now() - started };
          } catch (error: any) {
            // CommandExitError carries the result of a non-zero exit.
            if (typeof error?.exitCode === "number") {
              return { exitCode: error.exitCode, stdout: capOutput(error.stdout || ""), stderr: capOutput(error.stderr || ""), durationMs: Date.now() - started };
            }
            const timedOut = /timeout/i.test(String(error?.name || error?.message));
            return { exitCode: 124, stdout: "", stderr: String(error?.message || error), durationMs: Date.now() - started, timedOut };
          }
        },
        async setEgress(policy) {
          await sandbox.updateNetwork(toE2BNetwork(policy));
        },
        async destroy() {
          await sandbox.kill().catch(() => undefined);
        },
      };
    },
  };
}

export async function e2bHealth(creds: E2BCredentials): Promise<{ ok: boolean; message: string }> {
  const domain = process.env.E2B_DOMAIN || "e2b.app";
  const res = await fetch(`https://api.${domain}/sandboxes`, {
    headers: { "X-API-KEY": creds.apiKey },
    signal: AbortSignal.timeout(15_000),
  });
  if (res.ok) return { ok: true, message: "E2B API key accepted." };
  const body = await res.json().catch(() => ({}));
  return { ok: false, message: body?.message || `E2B API HTTP ${res.status}` };
}
