import type { EgressPolicy, ExecResult, SandboxFile, SandboxProvider, SandboxSession, SandboxSpec } from "../types";
import { capOutput } from "../types";

/**
 * Docker Sandboxes (Docker Cloud Sandboxes): one microVM per sandbox, with its own kernel,
 * on Docker-managed infrastructure. Driven through Docker's official TypeScript SDK
 * (`@docker/sandboxes`), authenticated with a Docker personal access token that has
 * "Allow Cloud Sandboxes access".
 *
 * Egress: the per-sandbox network policy is fixed at creation (deny-all plus allowed
 * `host:port` destinations), so ChainRivals reports it as "static": the toolchain hosts
 * and the RPC relay share one allowlist. Docker enforces it outside the VM.
 */
export interface DockerSandboxesCredentials {
  /** Docker ID that owns the personal access token. */
  username: string;
  /** Personal access token with "Allow Cloud Sandboxes access". */
  token: string;
  /** Optional organization UUID: sandboxes are created and billed in that org. */
  org?: string;
  /** Registry image (default buildpack-deps:bookworm-curl) or a prepared image resource (images/<uid>). */
  image?: string;
  /** Compute size: micro | small | medium | large | xl (default small: 2 vCPUs, 4 GiB). */
  size?: string;
}

/** Official Debian image with bash, curl, tar and CA certificates: enough for the Foundry setup script without apt. */
export const DOCKER_SANDBOXES_DEFAULT_IMAGE = "buildpack-deps:bookworm-curl";
const SIZES = new Set(["micro", "small", "medium", "large", "xl"]);

/** ChainRivals egress policy → Docker network policy (rules are host:port; HTTPS only). */
export function toDockerNetworkPolicy(policy: EgressPolicy): { mode: "allowAll" | "denyAll"; allowNetworks?: string[] } {
  if (policy.mode === "allow-all") return { mode: "allowAll" };
  if (policy.mode === "deny-all") return { mode: "denyAll" };
  const allow = [...new Set(policy.domains.map((d) => (/:\d+$/.test(d) ? d : `${d}:443`)))];
  return { mode: "denyAll", allowNetworks: allow };
}

function quote(s: string) {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

type SdkModule = typeof import("@docker/sandboxes");

/** Seam for tests: the real SDK module unless replaced. */
let loadSdk: () => Promise<SdkModule> = () => import("@docker/sandboxes");
export function setDockerSandboxesSdkForTests(loader: (() => Promise<SdkModule>) | null) {
  loadSdk = loader ?? (() => import("@docker/sandboxes"));
}

async function client(creds: DockerSandboxesCredentials) {
  const sdk = await loadSdk();
  const auth = sdk.pat({ username: creds.username, personalAccessToken: creds.token });
  return { sdk, client: new sdk.Sandboxes({ auth, ...(creds.org ? { org: creds.org } : {}) }) };
}

function errorText(error: unknown): string {
  const e = error as { message?: string; requestId?: string };
  return `${e?.message || String(error)}${e?.requestId ? ` (request ${e.requestId})` : ""}`;
}

export function dockerSandboxesProvider(creds: DockerSandboxesCredentials): SandboxProvider {
  return {
    id: "docker_sandboxes",
    name: "Docker Sandboxes",
    egressEnforcement: "static",
    async create(spec: SandboxSpec): Promise<SandboxSession> {
      const { client: api } = await client(creds);
      const image = creds.image?.trim() || DOCKER_SANDBOXES_DEFAULT_IMAGE;
      const size = creds.size && SIZES.has(creds.size) ? creds.size : "small";
      const options: Record<string, unknown> = {
        displayNamePrefix: "chainrivals-",
        resources: size,
        environment: spec.env,
        labels: { app: "chainrivals", ...(spec.labels || {}) },
        network: { policies: [toDockerNetworkPolicy(spec.egress)] },
        lifecycle: { timeoutMs: Math.max(60_000, spec.timeoutMs) },
        ...(image.startsWith("images/") ? { image } : { imageRef: image }),
      };
      const accepted: any = await (api as any).create(options);
      let sandbox: any;
      try {
        sandbox = await accepted.waitUntilRunning({ timeoutMs: Number(process.env.DOCKER_SANDBOXES_START_TIMEOUT_MS || 180_000) });
      } catch (error) {
        await accepted.delete?.().catch(() => undefined);
        throw new Error(`Docker sandbox did not start: ${errorText(error)}`);
      }

      // Work under the image user's home (root on ubuntu images, a regular user elsewhere).
      const probe: any = await sandbox.processes.run({ args: ["sh", "-c", 'mkdir -p "$HOME/work" && cd "$HOME/work" && pwd'] });
      const WORKDIR = String(probe?.stdout || "").trim().split("\n").pop() || "/tmp/work";
      const resolvePath = (p: string) => (p.startsWith("/") ? p : `${WORKDIR}/${p}`);
      const run = async (command: string, opts: { cwd?: string; env?: Record<string, string>; timeoutMs?: number } = {}) =>
        sandbox.processes.run(
          { args: ["bash", "-lc", command], env: opts.env, workingDir: opts.cwd ?? WORKDIR },
          opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : undefined,
        );

      return {
        id: String(sandbox.name),
        providerId: "docker_sandboxes",
        workdir: WORKDIR,
        egressEnforcement: "static",
        async writeFiles(files: SandboxFile[]) {
          const dirs = [...new Set(files.map((f) => resolvePath(f.path).replace(/\/[^/]*$/, "")))];
          if (dirs.length) await run(`mkdir -p ${dirs.map(quote).join(" ")}`);
          for (const f of files) {
            await sandbox.files.write(resolvePath(f.path), f.content, f.mode ? { mode: f.mode } : {});
          }
        },
        async exec(command, opts = {}): Promise<ExecResult> {
          const started = Date.now();
          try {
            const r: any = await run(command, { cwd: opts.cwd ? resolvePath(opts.cwd) : WORKDIR, env: opts.env, timeoutMs: opts.timeoutMs });
            return {
              exitCode: r.exitCode ?? 0,
              stdout: capOutput(String(r.stdout ?? "")),
              stderr: capOutput(String(r.stderr ?? "")) + (r.incomplete ? "\n…[output capped by Docker Sandboxes]" : ""),
              durationMs: Date.now() - started,
            };
          } catch (error: any) {
            const timedOut = /timeout|deadline/i.test(String(error?.name || error?.message));
            return { exitCode: 124, stdout: "", stderr: errorText(error), durationMs: Date.now() - started, timedOut };
          }
        },
        async destroy() {
          await sandbox.delete().catch(() => undefined);
        },
      };
    },
  };
}

export async function dockerSandboxesHealth(creds: DockerSandboxesCredentials): Promise<{ ok: boolean; message: string }> {
  try {
    const { client: api } = await client(creds);
    const page: any = await (api as any).list({ pageSize: 1 }, { timeoutMs: 20_000, maxRetries: 0 });
    const count = Array.isArray(page?.items) ? page.items.length : 0;
    return { ok: true, message: `Docker Sandboxes reachable${creds.org ? " (organization)" : ""}; ${count ? "existing sandboxes found" : "no sandboxes yet"}.` };
  } catch (error) {
    const text = errorText(error);
    if (/401|403|unauthor|permission|forbidden/i.test(text)) {
      return { ok: false, message: `Docker rejected the token. Use a personal access token with "Allow Cloud Sandboxes access" and the matching Docker ID. ${text}` };
    }
    return { ok: false, message: `Docker Sandboxes check failed: ${text}` };
  }
}
