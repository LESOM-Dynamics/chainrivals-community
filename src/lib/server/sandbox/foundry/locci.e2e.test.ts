/**
 * End-to-end through the Locci adapter: real forge (installed inside each box by
 * .cr/setup.sh, like a fresh Locci box), a real local chain (anvil) and the real
 * read-only RPC relay, against the Locci emulator (src/test/locciEmulator.ts).
 * Covers: fresh box, warm pool reuse, per-customer boxes, failover, relay-only rule.
 *
 *   Needs forge + anvil on PATH (contracts are compiled/deployed from the host) and
 *   GitHub reachable from boxes (forge download). Then:
 *   CR_LOCCI_E2E=1 npx vitest run src/lib/server/sandbox/foundry/locci.e2e.test.ts
 *
 * Optional, for test machines with restricted outbound access:
 *   CR_E2E_SEED_SVM=~/.svm             copy solc builds into new boxes (no binaries.soliditylang.org)
 *   CR_E2E_FORGE_STD_TARBALL=path.tgz  serve forge-std from a local mirror (no codeload.github.com),
 *                                      exercising SANDBOX_FORGE_STD_URL
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { LocciEmulator } from "@/test/locciEmulator";
import { locciProvider, locciPoolBoxName } from "../providers/locci";
import { relayRpc } from "../rpcRelay";
import { runFoundryHarness, type FoundryRunInput } from "./run";

const E2E = process.env.CR_LOCCI_E2E === "1";
const KEY = "lk_e2e_locci_key";
const ANVIL_PORT = 8561;
const RELAY_PORT = 8562;
const MIRROR_PORT = 8563;
const DEPLOYER_PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

vi.mock("@/lib/server/supabaseAdmin", () => ({ getSupabaseAdmin: () => null }));

const CONTRACTS = `// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.20;
contract LeakyVault {
    address public owner;
    constructor() payable { owner = msg.sender; }
    function setOwner(address o) external { owner = o; }
    function withdrawAll() external { payable(msg.sender).transfer(address(this).balance); }
    receive() external payable {}
}
contract SafeVault {
    address public owner;
    constructor() payable { owner = msg.sender; }
    function setOwner(address o) external { require(msg.sender == owner, "not owner"); owner = o; }
}
`;

function passEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy", "CURL_CA_BUNDLE", "SSL_CERT_FILE"]) {
    if (process.env[k]) out[k] = process.env[k]!;
  }
  return out;
}

describe.skipIf(!E2E)("Locci adapter e2e (emulator + forge + relay)", () => {
  let anvil: ChildProcess;
  let relay: Server;
  let mirror: Server | null = null;
  let relayCalls = 0;
  let leaky = "";
  let safe = "";
  const work = mkdtempSync(join(tmpdir(), "cr-locci-e2e-"));
  const seedSvm = process.env.CR_E2E_SEED_SVM;
  const primary = new LocciEmulator({ apiKey: KEY, seedHome: seedSvm ? { ".svm": seedSvm } : {}, extraEnv: passEnv() });
  const secondary = new LocciEmulator({ apiKey: KEY, seedHome: seedSvm ? { ".svm": seedSvm } : {}, extraEnv: passEnv() });
  const base = (over: Partial<FoundryRunInput>): FoundryRunInput =>
    // WatchTower: public built-in templates may run on Locci (relay-only), and they use the warm pool.
    // Investigator runs are confidential and never run on Locci Cloud (see dataClass.ts).
    ({ chainId: "1", template: "unprotected_call", params: {}, moduleId: "watchtower", authorized: true, ...over }) as FoundryRunInput;

  const deploy = (name: string, value?: string) => {
    const out = execFileSync(
      "forge",
      ["create", `src/Vaults.sol:${name}`, "--rpc-url", `http://127.0.0.1:${ANVIL_PORT}`, "--private-key", DEPLOYER_PK, "--broadcast", ...(value ? ["--value", value] : [])],
      { cwd: work, encoding: "utf8" },
    );
    const m = out.match(/Deployed to: (0x[0-9a-fA-F]{40})/);
    if (!m) throw new Error(`deploy ${name} failed: ${out}`);
    return m[1];
  };

  beforeAll(async () => {
    anvil = spawn("anvil", ["--port", String(ANVIL_PORT), "--chain-id", "1", "--silent"], { stdio: "ignore" });
    for (let i = 0; i < 50; i++) {
      const up = await fetch(`http://127.0.0.1:${ANVIL_PORT}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' })
        .then((r) => r.ok)
        .catch(() => false);
      if (up) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    mkdirSync(join(work, "src"), { recursive: true });
    writeFileSync(join(work, "foundry.toml"), `[profile.default]\nsrc = "src"\nout = "out"\noffline = true\n`);
    writeFileSync(join(work, "src/Vaults.sol"), CONTRACTS);
    leaky = deploy("LeakyVault", "5ether");
    safe = deploy("SafeVault");

    vi.stubEnv("SANDBOX_RELAY_SECRET", "e2e-relay-secret-e2e-relay-secret-1234");
    vi.stubEnv("SANDBOX_RPC_URL_1", `http://127.0.0.1:${ANVIL_PORT}`);
    relay = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      relayCalls++;
      const out = await relayRpc(decodeURIComponent((req.url || "").split("/").pop() || ""), Buffer.concat(chunks).toString("utf8"));
      res.writeHead(out.status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(out.body));
    });
    await new Promise<void>((r) => relay.listen(RELAY_PORT, "127.0.0.1", () => r()));
    vi.stubEnv("SANDBOX_RELAY_BASE_URL", `http://127.0.0.1:${RELAY_PORT}`);
    const tarball = process.env.CR_E2E_FORGE_STD_TARBALL;
    if (tarball) {
      const bytes = readFileSync(tarball);
      mirror = createServer((_req, res) => {
        res.writeHead(200, { "Content-Type": "application/gzip" });
        res.end(bytes);
      });
      await new Promise<void>((r) => mirror!.listen(MIRROR_PORT, "127.0.0.1", () => r()));
      vi.stubEnv("SANDBOX_FORGE_STD_URL", `http://127.0.0.1:${MIRROR_PORT}/forge-std.tar.gz`);
    }
    await primary.start();
    await secondary.start();
  }, 120_000);

  afterAll(async () => {
    anvil?.kill();
    relay?.close();
    mirror?.close();
    await primary.stop();
    await secondary.stop();
    rmSync(work, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  const cloud = () => locciProvider({ apiKey: KEY, apiUrl: primary.url }, "locci");
  const selfHosted = () => locciProvider({ apiKey: KEY, apiUrl: secondary.url }, "locci_self_hosted");

  it("fresh box: installs forge, reproduces through the relay, keeps the box warm, deletes the run dir", async () => {
    const before = relayCalls;
    const r = await runFoundryHarness(base({ params: { target: leaky, signature: "setOwner(address)", args: ["ATTACKER"] } }), { provider: cloud(), source: "env" }, { userId: "u1", orgId: "org-a" });
    expect(r.error).toBeUndefined();
    expect(r.provider.id).toBe("locci");
    expect(r.isolation.rpcMode).toBe("relay");
    expect(r.isolation.runEgress).toBe("unenforced");
    expect(r.notes.join("\n")).toMatch(/Locci boxes have open outbound internet/);
    expect(r.outcome).toBe("vulnerable");
    expect(r.forgeVersion).toMatch(/forge/);
    expect(relayCalls).toBeGreaterThan(before);

    const pool = [...primary.boxes.values()].filter((b) => b.name === locciPoolBoxName("org-a"));
    expect(pool).toHaveLength(1);
    const boxId = pool[0].box_id;
    expect(existsSync(primary.hostPath(boxId, "/workspace/.cr-cache"))).toBe(true);
    // forge stays installed in the box's home; this run's directory is gone.
    expect(execFileSync("ls", [primary.hostPath(boxId, "/workspace/runs")], { encoding: "utf8" }).trim()).toBe("");
  }, 300_000);

  it("warm pool: the same customer reuses the box, with the cached toolchain", async () => {
    const r = await runFoundryHarness(base({ params: { target: safe, signature: "setOwner(address)", args: ["ATTACKER"] } }), { provider: cloud(), source: "env" }, { userId: "u1", orgId: "org-a" });
    expect(r.outcome).toBe("not_reproduced");
    expect(r.tests[0].reason).toMatch(/access control held|not owner/);
    expect(r.notes.join("\n")).toMatch(/Warm sandbox/);
    expect([...primary.boxes.values()].filter((b) => b.name === locciPoolBoxName("org-a"))).toHaveLength(1);
    // Warm setup skips the forge download.
    expect(r.timings.setupMs).toBeLessThan(60_000);
  }, 300_000);

  it("value extraction on a warm box", async () => {
    const r = await runFoundryHarness(base({ template: "value_extraction", params: { target: leaky, signature: "withdrawAll()", args: [] } }), { provider: cloud(), source: "env" }, { userId: "u1", orgId: "org-a" });
    expect(r.outcome).toBe("vulnerable");
    expect(r.tests[0].logs.join("\n")).toMatch(/native_delta_wei: 5000000000000000000/);
  }, 300_000);

  it("never shares a box between customers", async () => {
    const r = await runFoundryHarness(base({ params: { target: leaky, signature: "setOwner(address)", args: ["ATTACKER"] } }), { provider: cloud(), source: "env" }, { userId: "u2", orgId: "org-b" });
    expect(r.outcome).toBe("vulnerable");
    expect(r.notes.join("\n")).not.toMatch(/Warm sandbox/);
    const names = [...primary.boxes.values()].map((b) => b.name);
    expect(names).toContain(locciPoolBoxName("org-a"));
    expect(names).toContain(locciPoolBoxName("org-b"));
  }, 300_000);

  it("fails over to the self-hosted microVM pool when Locci Cloud has no capacity", async () => {
    primary.failCreateStatus = 503;
    try {
      const r = await runFoundryHarness(
        base({ params: { target: leaky, signature: "setOwner(address)", args: ["ATTACKER"] } }),
        { provider: cloud(), source: "connector", fallbacks: [{ provider: selfHosted(), source: "env" }] },
        { userId: "u3", orgId: "org-c" },
      );
      expect(r.outcome).toBe("vulnerable");
      expect(r.provider.id).toBe("locci_self_hosted");
      expect(r.notes.join("\n")).toMatch(/Failover: Locci Box: .*capacity|Failover: Locci Box: .*Maximum/);
      expect([...secondary.boxes.values()].some((b) => b.name === locciPoolBoxName("org-c"))).toBe(true);
    } finally {
      primary.failCreateStatus = null;
    }
  }, 300_000);

  it("refuses to give Locci Cloud a direct (keyed) RPC URL", async () => {
    vi.stubEnv("SANDBOX_RELAY_BASE_URL", "");
    vi.stubEnv("APP_URL", "http://localhost:8080");
    try {
      const r = await runFoundryHarness(base({ params: { target: leaky, signature: "setOwner(address)", args: ["ATTACKER"] } }), { provider: cloud(), source: "env" }, { userId: "u1", orgId: "org-a" });
      expect(r.isolation.rpcMode).toBe("direct");
      expect(r.outcome).toBe("error");
      expect(r.error).toMatch(/only runs with the read-only RPC relay/);
    } finally {
      vi.stubEnv("SANDBOX_RELAY_BASE_URL", `http://127.0.0.1:${RELAY_PORT}`);
    }
  }, 120_000);

  it("unpooled runs delete their box", async () => {
    const provider = locciProvider({ apiKey: KEY, apiUrl: primary.url, pool: false }, "locci");
    const before = primary.boxes.size;
    const r = await runFoundryHarness(base({ params: { target: leaky, signature: "setOwner(address)", args: ["ATTACKER"] } }), { provider, source: "env" }, { userId: "u1", orgId: "org-a" });
    expect(r.outcome).toBe("vulnerable");
    expect(primary.boxes.size).toBe(before);
  }, 300_000);
});
