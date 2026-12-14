import { describe, expect, it } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findingEvents, parseFindings, prepareCommand, readShare, redact, redactDeep, shapeResult } from "../src/jobs";
import { pickRootfs, WSL_CONF } from "../src/backends/wsl2";
import { limaYaml } from "../src/backends/lima";
import { chooseBackend, preferenceOrder } from "../src/backends";
import { decode } from "../src/backends/common";
import { ComputeAgent } from "../src/agent";

describe("findings", () => {
  it("parses ::finding:: lines and ignores the rest", () => {
    const out = 'hello\n::finding::{"title":"Drain","severity":"high","txHash":"0x1"}\n::finding::not json\n::finding::{"no":"title"}\n';
    expect(parseFindings(out)).toEqual([{ title: "Drain", severity: "high", txHash: "0x1" }]);
  });
  it("dedupes repeated findings across watcher runs", () => {
    const seen = new Set<string>();
    const line = '::finding::{"title":"Outflow","txHash":"0xabc"}';
    expect(findingEvents(line, seen)).toHaveLength(1);
    expect(findingEvents(line, seen)).toHaveLength(0);
  });
});

describe("secrets", () => {
  it("redacts secret values everywhere in a result", () => {
    const secrets = { RPC: "https://eth.example/v2/supersecretkey" };
    expect(redact("using https://eth.example/v2/supersecretkey now", secrets)).toBe("using [secret:RPC] now");
    expect(redactDeep({ a: ["x https://eth.example/v2/supersecretkey"] }, secrets)).toEqual({ a: ["x [secret:RPC]"] });
    expect(redact("short ab", { S: "ab" })).toBe("short ab"); // too short to redact safely
  });
  it("refuses missing secrets and shares with an actionable message", () => {
    expect(() => prepareCommand({ command: "x", secretRefs: ["MISSING"] }, { secrets: {}, shares: {} })).toThrow(/secrets set MISSING/);
    expect(() => prepareCommand({ command: "x", shareRefs: ["repo"] }, { secrets: {}, shares: {} })).toThrow(/shares add repo/);
  });
  it("injects secrets as env and defaults to no network", () => {
    const p = prepareCommand({ command: "x", secretRefs: ["RPC"], env: { A: "1" } }, { secrets: { RPC: "https://rpc" }, shares: {} });
    expect(p.env).toEqual({ A: "1", RPC: "https://rpc" });
    expect(p.egress).toEqual({ mode: "deny-all" });
  });
});

describe("shares", () => {
  it("copies text files, skipping .git, node_modules, binaries and oversized files", () => {
    const root = mkdtempSync(join(tmpdir(), "share-"));
    mkdirSync(join(root, "src"));
    mkdirSync(join(root, ".git"));
    mkdirSync(join(root, "node_modules"));
    writeFileSync(join(root, "src", "Vault.sol"), "contract Vault {}");
    writeFileSync(join(root, ".git", "HEAD"), "ref");
    writeFileSync(join(root, "node_modules", "x.js"), "x");
    writeFileSync(join(root, "logo.png"), Buffer.from([0x89, 0x50, 0, 0, 1]));
    writeFileSync(join(root, "big.txt"), "a".repeat(1_100_000));
    const { files, skipped } = readShare("repo", root);
    expect(files.map((f) => f.path)).toEqual(["shares/repo/src/Vault.sol"]);
    expect(skipped).toBe(2);
    const p = prepareCommand({ command: "x", shareRefs: ["repo"] }, { secrets: {}, shares: { repo: root } });
    expect(p.env.CR_SHARE_REPO).toBe("shares/repo");
  });
});

describe("results", () => {
  it("summary results keep only the exit code and the last lines", () => {
    const r = shapeResult({ exitCode: 1, stdout: Array.from({ length: 50 }, (_, i) => `line ${i}`).join("\n"), stderr: "boom", durationMs: 5 }, "summary");
    expect(r.exitCode).toBe(1);
    expect(String(r.tail).split("\n")).toHaveLength(20);
    expect(r).not.toHaveProperty("stdout");
  });
});

describe("WSL 2 backend", () => {
  it("locks the distro down: no Windows drives, no interop", () => {
    expect(WSL_CONF).toContain("[automount]\nenabled=false");
    expect(WSL_CONF).toContain("[interop]\nenabled=false");
    expect(WSL_CONF).toContain("appendWindowsPath=false");
  });
  it("picks the Ubuntu 24.04 rootfs for the CPU from SHA256SUMS", () => {
    const sums = [
      "aaa *ubuntu-noble-wsl-amd64-ubuntu.rootfs.tar.gz",
      "bbb *ubuntu-noble-wsl-amd64-ubuntu24.04lts.rootfs.tar.gz",
      "ccc *ubuntu-noble-wsl-arm64-ubuntu24.04lts.rootfs.tar.gz",
      "ddd *ubuntu-noble-wsl-amd64-wsl.manifest",
    ].join("\n");
    expect(pickRootfs(sums, "amd64")).toEqual({ sha256: "bbb", file: "ubuntu-noble-wsl-amd64-ubuntu24.04lts.rootfs.tar.gz" });
    expect(pickRootfs(sums, "arm64")?.sha256).toBe("ccc");
    expect(pickRootfs("", "amd64")).toBeNull();
    // releases.ubuntu.com now ships the new .wsl format: preferred, newest point release first.
    const rel = ["eee *ubuntu-24.04.4-wsl-amd64.wsl", "fff *ubuntu-24.04.5-wsl-amd64.wsl", "ggg *ubuntu-24.04.5-live-server-amd64.iso"].join("\n");
    expect(pickRootfs(rel, "amd64")).toEqual({ sha256: "fff", file: "ubuntu-24.04.5-wsl-amd64.wsl" });
    expect(pickRootfs(rel, "arm64")).toBeNull();
  });
  it("decodes wsl.exe's UTF-16 output", () => {
    expect(decode(Buffer.from("ChainRivals-Compute\r\n", "utf16le")).trim()).toBe("ChainRivals-Compute");
    expect(decode(Buffer.from("plain", "utf8"))).toBe("plain");
  });
});

describe("Lima backend", () => {
  it("mounts no host folders and forwards only the runner port to 127.0.0.1", () => {
    const y = limaYaml({ runnerPort: 18787, vmCpus: 4, vmMemoryGiB: 8 } as any, "vz");
    expect(y).toContain("vmType: vz");
    expect(y).toContain("mounts: []");
    expect(y).toContain("guestPort: 18787");
    expect(y).toContain('hostIP: "127.0.0.1"');
    expect(y).toContain("ignore: true");
    expect(y).toContain("cpus: 4");
  });
});

describe("backend choice", () => {
  const info = (id: string, available: boolean, isolation = "vm") => ({ backend: { id } as any, info: { id, available, isolation: isolation as any } });
  it("prefers a real VM, falls back to Docker, never silently to the process backend", () => {
    expect(preferenceOrder("desktop", "win32")).toEqual(["wsl2", "docker"]);
    expect(preferenceOrder("desktop", "darwin")[0]).toBe("lima");
    const found = [info("wsl2", false), info("lima", false), info("docker", true, "container"), info("process", true, "none")];
    const pick = chooseBackend("auto", found, { kind: "desktop" });
    expect("error" in pick ? pick.error : pick.backend.id).toBe("docker");
    const none = chooseBackend("auto", [info("wsl2", false), info("docker", false), info("process", true, "none")], { kind: "desktop" });
    expect("error" in none).toBe(true);
    expect("error" in chooseBackend("process", found, { kind: "desktop" })).toBe(true);
    expect("error" in chooseBackend("process", found, { kind: "desktop", allowUnsafeProcessBackend: true })).toBe(false);
  });
});

describe("allowSecretHosts", () => {
  it("opens only the hosts of URL secrets, keeping the URL on the machine", () => {
    const p = prepareCommand({ command: "x", secretRefs: ["RPC", "PLAIN"], allowSecretHosts: true, egress: { mode: "deny-all" } }, { secrets: { RPC: "https://eth-mainnet.g.alchemy.com/v2/key", PLAIN: "not-a-url" }, shares: {} });
    expect(p.egress).toEqual({ mode: "allowlist", domains: ["eth-mainnet.g.alchemy.com"] });
    const q = prepareCommand({ command: "x", secretRefs: ["RPC"] }, { secrets: { RPC: "https://rpc.example" }, shares: {} });
    expect(q.egress).toEqual({ mode: "deny-all" });
  });
});

describe("slots", () => {
  it("watchers take a slot only while they scan", () => {
    const a = new ComputeAgent({ server: "http://x", token: "cra_x", name: "t" } as never);
    const add = (id: string, kind: string, ticking = false) =>
      a.running.set(id, { job: { id, kind } as never, ops: Promise.resolve(), cancelled: false, status: "running", startedAt: 0, ticking });
    add("w1", "watch");
    add("w2", "watch");
    expect(a.busy()).toBe(0);
    add("w3", "watch", true);
    add("c1", "command");
    expect(a.busy()).toBe(2);
  });
});

describe("shutdown", () => {
  it("hands watchers back so they resume, and ends other jobs", async () => {
    const seen: Array<{ id: string; body: Record<string, unknown> }> = [];
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        seen.push({ id: new URL(req.url).pathname.split("/").pop() || "", body: (await req.json()) as Record<string, unknown> });
        return Response.json({ ok: true, status: "queued" });
      },
    });
    try {
      const a = new ComputeAgent({ server: `http://127.0.0.1:${server.port}`, token: "cra_x", name: "t" } as never);
      const add = (id: string, kind: string) => a.running.set(id, { job: { id, kind } as never, ops: Promise.resolve(), cancelled: false, status: "running", startedAt: 0 });
      add("w1", "watch");
      add("c1", "command");
      await a.stop();
      expect(seen.find((s) => s.id === "w1")?.body).toEqual({ release: true });
      expect(seen.find((s) => s.id === "c1")?.body).toMatchObject({ status: "cancelled" });
      expect(a.running.size).toBe(0);
    } finally {
      server.stop(true);
    }
  });
});
