import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ChildProcess } from "node:child_process";
import { paths } from "../config";
import { log } from "../log";
import type { BackendInfo } from "../protocol";
import { bootstrapScript, envArgs, run, runnerEnv, runnerSource, spawnAttached, waitForRunner, type Backend, type RunnerEndpoint, type StartContext } from "./common";

export const WSL_DISTRO = "ChainRivals-Compute";
/**
 * Official Ubuntu 24.04 WSL images, newest format first: the .wsl release image (a tar the
 * `wsl --import` command accepts), then the older cloud-images rootfs. Each folder has SHA256SUMS.
 */
const ROOTFS_SOURCES = ["https://releases.ubuntu.com/noble/", "https://cloud-images.ubuntu.com/wsl/releases/noble/current/"];

/**
 * Locked-down WSL settings for the ChainRivals distro: no Windows drives mounted, no launching
 * Windows programs, no Windows PATH. Jobs in this VM can't see C:\ or start .exe files.
 */
export const WSL_CONF = `[automount]
enabled=false
mountFsTab=false

[interop]
enabled=false
appendWindowsPath=false

[user]
default=root

[boot]
systemd=false
`;

function wsl(args: string[], opts: { input?: string; timeoutMs?: number } = {}) {
  return run("wsl.exe", args, { ...opts, timeoutMs: opts.timeoutMs ?? 120_000 });
}

/** Pick the Ubuntu 24.04 WSL root filesystem for this CPU from Canonical's SHA256SUMS. */
export function pickRootfs(sums: string, arch: "amd64" | "arm64"): { file: string; sha256: string } | null {
  const lines = sums
    .split("\n")
    .map((l) => l.trim().split(/\s+\*?/))
    .filter((p) => p.length === 2 && (/rootfs\.tar\.gz$/.test(p[1]) || /-wsl-[a-z0-9]+\.wsl$/.test(p[1])) && (p[1].includes(`-${arch}-`) || p[1].endsWith(`-${arch}.wsl`)));
  const rank = (f: string) => (/\.wsl$/.test(f) ? 0 : /ubuntu24\.04lts/.test(f) ? 1 : /24\.04lts/.test(f) ? 2 : /-wsl\.rootfs/.test(f) ? 3 : 4);
  lines.sort((a, b) => rank(a[1]) - rank(b[1]) || b[1].localeCompare(a[1], undefined, { numeric: true }));
  return lines[0] ? { sha256: lines[0][0], file: lines[0][1] } : null;
}

async function download(url: string, dest: string, expectSha: string | null, progress: (m: string) => void) {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}) ${url}`);
  const total = Number(res.headers.get("content-length")) || 0;
  const hash = createHash("sha256");
  const tmp = `${dest}.part`;
  const out = createWriteStream(tmp);
  let got = 0;
  let lastPct = -10;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    hash.update(chunk);
    got += chunk.length;
    if (!out.write(chunk)) await new Promise((r) => out.once("drain", r));
    const pct = total ? Math.floor((got / total) * 100) : 0;
    if (pct >= lastPct + 10) {
      lastPct = pct;
      progress(`Downloading Ubuntu for WSL… ${pct}%`);
    }
  }
  await new Promise<void>((r, j) => out.end((e?: Error) => (e ? j(e) : r())));
  const sha = hash.digest("hex");
  if (expectSha && sha !== expectSha) {
    rmSync(tmp, { force: true });
    throw new Error(`Checksum mismatch for ${url}`);
  }
  renameSync(tmp, dest);
}

/** Windows: one dedicated WSL2 distro (a Hyper-V utility VM) running the ChainRivals Runner. */
export function wsl2Backend(): Backend {
  let child: ChildProcess | null = null;
  return {
    id: "wsl2",
    async detect(): Promise<BackendInfo> {
      if (process.platform !== "win32") return { id: "wsl2", available: false, isolation: "vm", note: "Windows only." };
      const st = await wsl(["--status"], { timeoutMs: 20_000 });
      if (st.code !== 0 && !/Default Version|Standardversion/i.test(st.stdout)) {
        return { id: "wsl2", available: false, isolation: "vm", note: "WSL is not installed. Run `wsl --install --no-distribution` in an admin terminal, then restart." };
      }
      if (/Default Version:\s*1/i.test(st.stdout)) {
        return { id: "wsl2", available: true, isolation: "vm", egress: "dynamic", note: "WSL default version is 1; the ChainRivals distro is created as WSL 2 anyway." };
      }
      return { id: "wsl2", available: true, isolation: "vm", egress: "dynamic", note: "WSL 2 (Hyper-V lightweight VM)." };
    },
    async start({ cfg, progress }: StartContext): Promise<RunnerEndpoint> {
      const list = await wsl(["--list", "--quiet"], { timeoutMs: 30_000 });
      const exists = list.stdout.split(/\r?\n/).map((s) => s.trim()).includes(WSL_DISTRO);
      if (!exists) {
        const arch = process.arch === "arm64" ? "arm64" : "amd64";
        mkdirSync(paths.vm, { recursive: true });
        const custom = process.env.CHAINRIVALS_WSL_ROOTFS_URL;
        let url = custom || "";
        let sha: string | null = null;
        if (!custom) {
          progress("Finding the Ubuntu 24.04 image for WSL…");
          for (const base of ROOTFS_SOURCES) {
            const sums = await fetch(`${base}SHA256SUMS`).then(
              (r) => (r.ok ? r.text() : ""),
              () => "",
            );
            const pick = pickRootfs(sums, arch);
            if (pick) {
              url = base + pick.file;
              sha = pick.sha256;
              break;
            }
          }
          if (!url) throw new Error("Could not find an Ubuntu WSL image. Set CHAINRIVALS_WSL_ROOTFS_URL to a rootfs .tar.gz or .wsl file.");
          log("info", `WSL image: ${url}`);
        }
        const tar = join(paths.vm, `ubuntu-wsl-${arch}.rootfs.tar.gz`);
        if (!existsSync(tar) || statSync(tar).size < 50_000_000) await download(url, tar, sha, progress);
        progress("Creating the ChainRivals WSL distro…");
        const dir = join(paths.vm, "wsl2");
        mkdirSync(dir, { recursive: true });
        const imp = await wsl(["--import", WSL_DISTRO, dir, tar, "--version", "2"], { timeoutMs: 15 * 60_000 });
        if (imp.code !== 0) throw new Error(`wsl --import failed: ${(imp.stderr || imp.stdout).trim()}`);
        rmSync(tar, { force: true });
      }
      // Always (re)apply the locked-down config, then restart the distro so it takes effect.
      const cur = await wsl(["-d", WSL_DISTRO, "-u", "root", "--", "cat", "/etc/wsl.conf"], { timeoutMs: 60_000 });
      if (cur.stdout.replace(/\r/g, "") !== WSL_CONF) {
        await wsl(["-d", WSL_DISTRO, "-u", "root", "--", "sh", "-c", "cat > /etc/wsl.conf"], { input: WSL_CONF });
        await wsl(["--terminate", WSL_DISTRO]);
      }
      progress("Preparing the VM (Node, Foundry, solc — first start only)…");
      const boot = await wsl(["-d", WSL_DISTRO, "-u", "root", "--", "bash", "-s"], { input: bootstrapScript, timeoutMs: 40 * 60_000 });
      if (boot.code !== 0) throw new Error(`VM setup failed: ${(boot.stderr || boot.stdout).slice(-1500)}`);
      await wsl(["-d", WSL_DISTRO, "-u", "root", "--", "sh", "-c", "mkdir -p /opt/chainrivals/runner && cat > /opt/chainrivals/runner/server.mjs"], { input: runnerSource });
      await wsl(["-d", WSL_DISTRO, "-u", "root", "--", "sh", "-c", "pkill -f /opt/chainrivals/runner/server.mjs || true"]);

      progress("Starting the runner in WSL…");
      const env = runnerEnv(cfg);
      child = spawnAttached("wsl.exe", ["-d", WSL_DISTRO, "-u", "root", "--", "env", ...envArgs(env), "node", "/opt/chainrivals/runner/server.mjs"], (line) => log("info", `[vm] ${line}`));
      const alive = () => child != null && child.exitCode == null;
      let url = `http://127.0.0.1:${cfg.runnerPort}`;
      try {
        await waitForRunner(url, cfg.runnerToken, 45_000, alive);
      } catch (e) {
        // localhostForwarding off (or mirrored networking quirks): reach the VM by its own address.
        const ip = (await wsl(["-d", WSL_DISTRO, "-u", "root", "--", "hostname", "-I"])).stdout.trim().split(/\s+/)[0];
        if (!ip || !alive()) throw e;
        url = `http://${ip}:${cfg.runnerPort}`;
        await waitForRunner(url, cfg.runnerToken, 30_000, alive);
      }
      return { url, token: cfg.runnerToken };
    },
    async stop() {
      child?.kill();
      child = null;
      await wsl(["--terminate", WSL_DISTRO]);
    },
    async reset() {
      child?.kill();
      child = null;
      await wsl(["--unregister", WSL_DISTRO], { timeoutMs: 300_000 });
    },
  };
}
