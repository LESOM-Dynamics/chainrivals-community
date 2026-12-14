import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ChildProcess } from "node:child_process";
import { paths, type AgentConfig } from "../config";
import { log } from "../log";
import type { BackendInfo } from "../protocol";
import { bootstrapScript, envArgs, run, runnerEnv, runnerSource, spawnAttached, waitForRunner, type Backend, type RunnerEndpoint, type StartContext } from "./common";

export const LIMA_INSTANCE = "chainrivals-compute";
const IMG = "https://cloud-images.ubuntu.com/releases/24.04/release/ubuntu-24.04-server-cloudimg";

/** Lima instance definition: Ubuntu 24.04, no host folders mounted, runner port on 127.0.0.1 only. */
export function limaYaml(cfg: AgentConfig, vmType: "vz" | "qemu"): string {
  return `# Managed by chainrivals-agent. Recreate with: chainrivals-agent vm reset
vmType: ${vmType}
cpus: ${cfg.vmCpus || 2}
memory: "${cfg.vmMemoryGiB || 4}GiB"
disk: "30GiB"
images:
  - location: "${IMG}-amd64.img"
    arch: "x86_64"
  - location: "${IMG}-arm64.img"
    arch: "aarch64"
# No host folders: jobs never see your files unless you share a folder with the agent.
mounts: []
containerd:
  system: false
  user: false
portForwards:
  - guestPort: ${cfg.runnerPort}
    hostIP: "127.0.0.1"
    hostPort: ${cfg.runnerPort}
  - guestIPMustBeZero: false
    guestPortRange: [1, 65535]
    ignore: true
`;
}

async function instanceStatus(): Promise<string | null> {
  const r = await run("limactl", ["list", "--json"], { timeoutMs: 30_000 });
  if (r.code !== 0) return null;
  for (const line of r.stdout.split("\n")) {
    try {
      const o = JSON.parse(line);
      if (o?.name === LIMA_INSTANCE) return String(o.status || "Unknown");
    } catch {
      /* not JSON */
    }
  }
  return null;
}

/** macOS: Apple Virtualization (vz). Linux: QEMU with KVM. Both through Lima (`limactl`). */
export function limaBackend(): Backend {
  let child: ChildProcess | null = null;
  const vmType: "vz" | "qemu" = process.platform === "darwin" ? "vz" : "qemu";
  const shell = (args: string[], opts: { input?: string; timeoutMs?: number } = {}) =>
    run("limactl", ["shell", "--workdir", "/", LIMA_INSTANCE, "sudo", ...args], { ...opts, timeoutMs: opts.timeoutMs ?? 120_000 });
  return {
    id: "lima",
    async detect(): Promise<BackendInfo> {
      if (process.platform === "win32") return { id: "lima", available: false, isolation: "vm", note: "Use WSL 2 on Windows." };
      const v = await run("limactl", ["--version"], { timeoutMs: 15_000 });
      if (v.code !== 0) {
        return { id: "lima", available: false, isolation: "vm", note: process.platform === "darwin" ? "Install Lima: brew install lima" : "Install Lima and QEMU (e.g. brew install lima, or your distro's lima + qemu-system packages)." };
      }
      if (vmType === "qemu" && !existsSync("/dev/kvm")) {
        return { id: "lima", available: false, isolation: "vm", note: "No /dev/kvm: hardware virtualization is off or unavailable (nested VM?). Docker is used instead." };
      }
      return { id: "lima", available: true, isolation: "vm", egress: "dynamic", note: `${v.stdout.trim()} · ${vmType === "vz" ? "Apple Virtualization" : "QEMU/KVM"}` };
    },
    async start({ cfg, progress }: StartContext): Promise<RunnerEndpoint> {
      let status = await instanceStatus();
      if (!status) {
        progress("Creating the ChainRivals VM (downloads Ubuntu, first start only)…");
        mkdirSync(paths.vm, { recursive: true });
        const file = join(paths.vm, "lima.yaml");
        writeFileSync(file, limaYaml(cfg, vmType));
        const c = await run("limactl", ["create", `--name=${LIMA_INSTANCE}`, "--tty=false", file], { timeoutMs: 30 * 60_000 });
        if (c.code !== 0) throw new Error(`limactl create failed: ${(c.stderr || c.stdout).slice(-1500)}`);
        status = "Stopped";
      }
      if (status !== "Running") {
        progress("Starting the ChainRivals VM…");
        const s = await run("limactl", ["start", "--tty=false", LIMA_INSTANCE], { timeoutMs: 20 * 60_000 });
        if (s.code !== 0) throw new Error(`limactl start failed: ${(s.stderr || s.stdout).slice(-1500)}`);
      }
      progress("Preparing the VM (Node, Foundry, solc — first start only)…");
      const boot = await shell(["bash", "-s"], { input: bootstrapScript, timeoutMs: 40 * 60_000 });
      if (boot.code !== 0) throw new Error(`VM setup failed: ${(boot.stderr || boot.stdout).slice(-1500)}`);
      await shell(["sh", "-c", "mkdir -p /opt/chainrivals/runner && cat > /opt/chainrivals/runner/server.mjs"], { input: runnerSource });
      await shell(["sh", "-c", "pkill -f /opt/chainrivals/runner/server.mjs || true"]);
      progress("Starting the runner in the VM…");
      child = spawnAttached("limactl", ["shell", "--workdir", "/", LIMA_INSTANCE, "sudo", "env", ...envArgs(runnerEnv(cfg)), "node", "/opt/chainrivals/runner/server.mjs"], (line) => log("info", `[vm] ${line}`));
      const url = `http://127.0.0.1:${cfg.runnerPort}`;
      await waitForRunner(url, cfg.runnerToken, 90_000, () => child != null && child.exitCode == null);
      return { url, token: cfg.runnerToken };
    },
    async stop() {
      child?.kill();
      child = null;
      await run("limactl", ["stop", LIMA_INSTANCE], { timeoutMs: 120_000 });
    },
    async reset() {
      child?.kill();
      child = null;
      await run("limactl", ["delete", "--force", LIMA_INSTANCE], { timeoutMs: 300_000 });
    },
  };
}
