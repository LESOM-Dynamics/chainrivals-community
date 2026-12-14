import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { paths } from "../config";
import type { BackendInfo } from "../protocol";
import { envArgs, run, runnerEnv, runnerSource, waitForRunner, type Backend, type RunnerEndpoint, type StartContext } from "./common";
// The same image as the hosted ChainRivals Runner.
import runnerDockerfile from "../../../runner/Dockerfile" with { type: "text" };

/** One container per paired machine identity, so several agents can share a Docker host. */
export function containerName(agentId?: string): string {
  return agentId ? `chainrivals-compute-${agentId.replace(/[^a-z0-9]/gi, "").slice(0, 12)}` : "chainrivals-compute";
}

async function runtimes(): Promise<string[]> {
  const r = await run("docker", ["info", "--format", "{{json .Runtimes}}"], { timeoutMs: 15_000 });
  if (r.code !== 0) return [];
  try {
    return Object.keys(JSON.parse(r.stdout.trim()) || {});
  } catch {
    return [];
  }
}

/**
 * Docker backend: the runner image in a container, published on 127.0.0.1 only. With gVisor
 * installed (`runsc` runtime) every container gets its own user-space kernel — the default for
 * servers and hosted pools. Without it the isolation is a container, and the agent says so.
 */
export function dockerBackend(agentId?: string): Backend {
  let lastRuntime: string | null = null;
  const CONTAINER = containerName(agentId);
  return {
    id: "docker",
    async detect(): Promise<BackendInfo> {
      const v = await run("docker", ["version", "--format", "{{.Server.Version}}"], { timeoutMs: 15_000 });
      if (v.code !== 0) {
        const missing = /not found|ENOENT|not recognized/i.test(v.stderr);
        return { id: "docker", available: false, isolation: "container", note: missing ? "Docker is not installed." : "Docker is installed but its daemon is not running." };
      }
      const rts = await runtimes();
      const gvisor = rts.includes("runsc");
      return {
        id: "docker",
        available: true,
        isolation: gvisor ? "gvisor" : "container",
        egress: "dynamic",
        note: gvisor ? `Docker ${v.stdout.trim()} with gVisor (runsc).` : `Docker ${v.stdout.trim()} without gVisor: install runsc for stronger isolation.`,
      };
    },
    async start({ cfg, progress }: StartContext): Promise<RunnerEndpoint> {
      // A published image (CHAINRIVALS_RUNNER_IMAGE / config runnerImage) skips the local build.
      const prebuilt = cfg.runnerImage || process.env.CHAINRIVALS_RUNNER_IMAGE || "";
      const tag = prebuilt || `chainrivals/compute-runner:${createHash("sha256").update(runnerDockerfile).update(runnerSource).digest("hex").slice(0, 12)}`;
      const have = await run("docker", ["image", "inspect", tag], { timeoutMs: 30_000 });
      if (have.code !== 0 && prebuilt) {
        progress(`Pulling ${prebuilt}…`);
        const p = await run("docker", ["pull", prebuilt], { timeoutMs: 30 * 60_000 });
        if (p.code !== 0) throw new Error(`docker pull ${prebuilt} failed: ${(p.stderr || p.stdout).slice(-800)}`);
      } else if (have.code !== 0) {
        progress("Building the runner image (first start only, a few minutes)…");
        const ctx = join(paths.cache, "runner-image");
        mkdirSync(ctx, { recursive: true });
        writeFileSync(join(ctx, "Dockerfile"), runnerDockerfile);
        writeFileSync(join(ctx, "server.mjs"), runnerSource);
        const b = await run("docker", ["build", "-t", tag, ctx], { timeoutMs: 30 * 60_000 });
        if (b.code !== 0) throw new Error(`docker build failed: ${(b.stderr || b.stdout).slice(-1500)}`);
      }
      // Recreate the container when the image or settings changed.
      const fingerprint = createHash("sha256").update(`${cfg.runnerPort}|${cfg.runnerToken}|${cfg.vmCpus}|${cfg.vmMemoryGiB}`).digest("hex").slice(0, 16);
      const imageId = (await run("docker", ["image", "inspect", "--format", "{{.Id}}", tag], { timeoutMs: 15_000 })).stdout.trim();
      const inspect = await run("docker", ["inspect", "--format", "{{.Image}}|{{.State.Running}}|{{index .Config.Labels \"chainrivals.config\"}}", CONTAINER], { timeoutMs: 15_000 });
      const [image, running, current] = inspect.code === 0 ? inspect.stdout.trim().split("|") : [];
      if (inspect.code !== 0 || image !== imageId || current !== fingerprint) {
        if (inspect.code === 0) await run("docker", ["rm", "-f", CONTAINER], { timeoutMs: 60_000 });
        const rts = await runtimes();
        lastRuntime = rts.includes("runsc") ? "runsc" : null;
        progress(`Starting the runner container${lastRuntime ? " with gVisor" : ""}…`);
        const env = runnerEnv(cfg);
        env.PORT = "8787";
        const args = [
          "run", "-d", "--name", CONTAINER, "--restart", "unless-stopped",
          "--label", `chainrivals.config=${fingerprint}`,
          "--cap-add", "NET_ADMIN",
          "-p", `127.0.0.1:${cfg.runnerPort}:8787`,
          "--memory", `${cfg.vmMemoryGiB || 4}g`, "--cpus", String(cfg.vmCpus || 2),
          ...(lastRuntime ? ["--runtime", lastRuntime] : []),
          ...envArgs(env).flatMap((e) => ["-e", e]),
          tag,
        ];
        const r = await run("docker", args, { timeoutMs: 120_000 });
        if (r.code !== 0) throw new Error(`docker run failed: ${(r.stderr || r.stdout).slice(-1500)}`);
      } else if (running !== "true") {
        await run("docker", ["start", CONTAINER], { timeoutMs: 60_000 });
      }
      const url = `http://127.0.0.1:${cfg.runnerPort}`;
      await waitForRunner(url, cfg.runnerToken, 120_000);
      return { url, token: cfg.runnerToken };
    },
    async stop() {
      await run("docker", ["stop", CONTAINER], { timeoutMs: 60_000 });
    },
    async reset() {
      await run("docker", ["rm", "-f", CONTAINER], { timeoutMs: 60_000 });
    },
  };
}
