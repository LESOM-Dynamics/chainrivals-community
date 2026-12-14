import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { paths } from "../config";
import { log } from "../log";
import type { BackendInfo } from "../protocol";
import { runnerEnv, runnerSource, waitForRunner, type Backend, type RunnerEndpoint, type StartContext } from "./common";

/**
 * No VM: the runner runs directly on this machine as your user. For development and CI only;
 * the agent refuses it unless `allowUnsafeProcessBackend` is set, and reports isolation "none".
 */
export function processBackend(): Backend {
  let child: ChildProcess | null = null;
  return {
    id: "process",
    async detect(): Promise<BackendInfo> {
      return { id: "process", available: true, isolation: "none", egress: "none", note: "No VM — development only." };
    },
    async start({ cfg }: StartContext): Promise<RunnerEndpoint> {
      const dir = join(paths.cache, "process-runner");
      mkdirSync(join(dir, "sandboxes"), { recursive: true });
      const file = join(dir, "server.mjs");
      writeFileSync(file, runnerSource);
      const env = { ...process.env, ...runnerEnv(cfg, { egress: false }), SANDBOX_ROOT: join(dir, "sandboxes") } as Record<string, string>;
      delete env.FORGE_STD_DIR;
      delete env.SVM_SEED_DIR;
      if (process.env.FORGE_STD_DIR) env.FORGE_STD_DIR = process.env.FORGE_STD_DIR;
      if (process.env.SVM_SEED_DIR) env.SVM_SEED_DIR = process.env.SVM_SEED_DIR;
      // A compiled agent can act as the Bun runtime (BUN_BE_BUN=1); during development use node.
      const compiled = !/(^|[\\/])(bun|node)(\.exe)?$/i.test(process.execPath);
      child = compiled
        ? spawn(process.execPath, [file], { env: { ...env, BUN_BE_BUN: "1" }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true })
        : spawn("node", [file], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      child.stdout?.on("data", (c) => log("info", `[runner] ${String(c).trim()}`));
      child.stderr?.on("data", (c) => log("warn", `[runner] ${String(c).trim()}`));
      const url = `http://127.0.0.1:${cfg.runnerPort}`;
      await waitForRunner(url, cfg.runnerToken, 20_000, () => child != null && child.exitCode == null);
      return { url, token: cfg.runnerToken };
    },
    async stop() {
      child?.kill();
      child = null;
    },
    async reset() {
      child?.kill();
      child = null;
    },
  };
}
