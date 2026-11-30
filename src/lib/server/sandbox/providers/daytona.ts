import type { EgressPolicy, ExecResult, SandboxFile, SandboxProvider, SandboxSession, SandboxSpec } from "../types";
import { capOutput } from "../types";

export interface DaytonaCredentials {
  apiKey: string;
  apiUrl?: string;
  target?: string;
  /** Optional image (e.g. one with Foundry pre-installed). Defaults to Daytona's default snapshot. */
  image?: string;
}

/** Daytona takes egress rules at creation time only (domain allowlist or block-all). */
export function toDaytonaNetwork(policy: EgressPolicy): { networkBlockAll?: boolean; domainAllowList?: string } {
  if (policy.mode === "allow-all") return {};
  if (policy.mode === "deny-all") return { networkBlockAll: true };
  return { domainAllowList: policy.domains.join(",") };
}

function quote(s: string) {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

export function daytonaProvider(creds: DaytonaCredentials): SandboxProvider {
  return {
    id: "daytona",
    name: "Daytona",
    egressEnforcement: "static",
    async create(spec: SandboxSpec): Promise<SandboxSession> {
      const { Daytona } = await import("@daytonaio/sdk");
      const daytona = new Daytona({ apiKey: creds.apiKey, apiUrl: creds.apiUrl || undefined, target: creds.target || undefined } as any);
      const params: any = {
        envVars: spec.env,
        labels: spec.labels,
        ephemeral: true,
        autoStopInterval: Math.max(1, Math.ceil(spec.timeoutMs / 60_000)),
        ...toDaytonaNetwork(spec.egress),
      };
      if (creds.image) params.image = creds.image;
      const sandbox: any = await daytona.create(params, { timeout: 180 });
      const home = String((await sandbox.getUserHomeDir?.().catch(() => null)) || "/home/daytona");
      const workdir = `${home}/work`;
      await sandbox.process.executeCommand(`mkdir -p ${quote(workdir)}`);
      const resolvePath = (p: string) => (p.startsWith("/") ? p : `${workdir}/${p}`);

      return {
        id: String(sandbox.id),
        providerId: "daytona",
        workdir,
        egressEnforcement: "static",
        async writeFiles(files: SandboxFile[]) {
          await sandbox.fs.uploadFiles(files.map((f) => ({ source: Buffer.from(f.content), destination: resolvePath(f.path) })));
        },
        async exec(command, opts = {}): Promise<ExecResult> {
          const started = Date.now();
          try {
            const r = await sandbox.process.executeCommand(
              `bash -c ${quote(command)}`,
              opts.cwd ? resolvePath(opts.cwd) : workdir,
              opts.env,
              opts.timeoutMs ? Math.ceil(opts.timeoutMs / 1000) : undefined,
            );
            // Daytona returns combined output in `result`.
            return { exitCode: r.exitCode ?? 0, stdout: capOutput(String(r.result ?? "")), stderr: "", durationMs: Date.now() - started };
          } catch (error: any) {
            const timedOut = /timeout/i.test(String(error?.message));
            return { exitCode: 124, stdout: "", stderr: String(error?.message || error), durationMs: Date.now() - started, timedOut };
          }
        },
        async destroy() {
          await sandbox.delete().catch(() => undefined);
        },
      };
    },
  };
}

export async function daytonaHealth(creds: DaytonaCredentials): Promise<{ ok: boolean; message: string }> {
  try {
    const { Daytona } = await import("@daytonaio/sdk");
    const daytona: any = new Daytona({ apiKey: creds.apiKey, apiUrl: creds.apiUrl || undefined, target: creds.target || undefined } as any);
    const iter = daytona.list();
    await iter.next();
    return { ok: true, message: "Daytona API key accepted." };
  } catch (error: any) {
    return { ok: false, message: error?.message || "Daytona health check failed." };
  }
}
