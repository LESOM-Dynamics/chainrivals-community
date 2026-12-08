import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dockPath, dockProvider, dockWriteCommands, shq } from "./dock";

const WORKDIR = "/home/user/work/chainrivals";
const creds = { url: "http://dock.test/", apiKey: "dk_test", workspaceId: "11111111-1111-4111-8111-111111111111" };

type Seen = { method: string; path: string; headers: Record<string, string>; body?: any };

/** In-memory Dock control plane. Exec runs for real in a temp dir standing in for the machine's workdir. */
function fakeDock(opts: { states?: string[] } = {}) {
  const seen: Seen[] = [];
  const root = mkdtempSync(join(tmpdir(), "dock-"));
  const states = [...(opts.states ?? ["provisioning", "ready"])];
  let state = states.shift()!;
  const ok = (data: unknown, status = 200) => new Response(JSON.stringify({ ok: true, data }), { status });
  const fetchMock = vi.fn(async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const headers = Object.fromEntries(Object.entries((init.headers as Record<string, string>) ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    seen.push({ method: init.method ?? "GET", path: url.pathname, headers, body });
    if (headers.authorization !== `Bearer ${creds.apiKey}`) {
      return new Response(JSON.stringify({ ok: false, code: "unauthorized", message: "bad key" }), { status: 401 });
    }
    if (init.method === "POST" && url.pathname === "/v1/docks") return ok({ id: "dock-1", state }, 201);
    if (init.method === "GET" && url.pathname === "/v1/docks/dock-1") {
      if (states.length) state = states.shift()!;
      return ok({ id: "dock-1", state });
    }
    if (init.method === "GET" && url.pathname === "/v1/docks") return ok([]);
    if (init.method === "POST" && url.pathname === "/v1/docks/dock-1/exec") {
      const command = String(body.command).split(WORKDIR).join(root);
      const cwd = String(body.cwd).split(WORKDIR).join(root);
      try {
        const stdout = execFileSync("bash", ["-c", command], { cwd: cwd === "/" ? root : cwd, env: { ...process.env, ...body.env } }).toString();
        return ok({ exitCode: 0, stdout, stderr: "", durationMs: 1 });
      } catch (e: any) {
        return ok({ exitCode: e.status ?? 1, stdout: String(e.stdout ?? ""), stderr: String(e.stderr ?? ""), durationMs: 1 });
      }
    }
    if (init.method === "DELETE" && url.pathname === "/v1/docks/dock-1") return ok({ operation: { id: "op-1" } });
    return new Response(JSON.stringify({ ok: false, code: "not_found", message: "no route" }), { status: 404 });
  });
  return { seen, root, fetchMock };
}

let dock: ReturnType<typeof fakeDock>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (dock) rmSync(dock.root, { recursive: true, force: true });
});

async function start(states?: string[]) {
  dock = fakeDock({ states });
  vi.stubGlobal("fetch", dock.fetchMock);
  const pending = dockProvider(creds).create({ timeoutMs: 120_000, egress: { mode: "allow-all" }, env: { FOO: "bar" }, labels: { run: "Run_42" } });
  await vi.runAllTimersAsync();
  return pending;
}

describe("Dock provider (experimental)", () => {
  it("creates a machine, waits until ready, and reports unenforced egress", async () => {
    const session = await start(["provisioning", "provisioning", "ready"]);
    const create = dock.seen.find((s) => s.method === "POST" && s.path === "/v1/docks")!;
    expect(create.body).toMatchObject({ workspaceId: creds.workspaceId, name: "cr-run-42", ttlSeconds: 180 });
    expect(create.headers["idempotency-key"]).toBeTruthy();
    expect(dock.seen.filter((s) => s.method === "GET").length).toBe(2);
    expect(session.providerId).toBe("dock");
    expect(session.egressEnforcement).toBe("none");
    expect(session.setEgress).toBeUndefined();
    expect(session.workdir).toBe(WORKDIR);
  });

  it("passes env per exec call and runs in the workdir", async () => {
    const session = await start();
    const r = await session.exec("echo $FOO-$BAZ && pwd", { env: { BAZ: "qux" } });
    expect(r.exitCode).toBe(0);
    expect(r.stdout.trim().split("\n")).toEqual(["bar-qux", dock.root]);
    const call = dock.seen.filter((s) => s.path.endsWith("/exec")).at(-1)!;
    expect(call.body).toMatchObject({ cwd: WORKDIR, env: { FOO: "bar", BAZ: "qux" }, timeoutSeconds: 300 });
  });

  it("writes files (including ones larger than one exec) byte for byte", async () => {
    const session = await start();
    const big = "contract X { /* ' quotes \" and $vars */ }\n".repeat(4000); // ~170 KB, several chunks
    await session.writeFiles([
      { path: "src/Big.sol", content: big },
      { path: "test/Exploit.t.sol", content: "pragma solidity ^0.8.20;\n" },
      { path: "run.sh", content: "#!/bin/sh\necho hi\n", mode: 0o755 },
    ]);
    expect(readFileSync(join(dock.root, "src/Big.sol"), "utf8")).toBe(big);
    expect(readFileSync(join(dock.root, "test/Exploit.t.sol"), "utf8")).toBe("pragma solidity ^0.8.20;\n");
    expect(statSync(join(dock.root, "run.sh")).mode & 0o777).toBe(0o755);
    for (const s of dock.seen.filter((x) => x.path.endsWith("/exec"))) {
      expect(Buffer.byteLength(s.body.command)).toBeLessThan(64 * 1024);
    }
  });

  it("deletes the machine with the confirm header on destroy", async () => {
    const session = await start();
    await session.destroy();
    const del = dock.seen.find((s) => s.method === "DELETE")!;
    expect(del.path).toBe("/v1/docks/dock-1");
    expect(del.headers["x-confirm-delete"]).toBe("dock-1");
  });

  it("cleans up and fails when the machine errors during provisioning", async () => {
    dock = fakeDock({ states: ["provisioning", "error"] });
    vi.stubGlobal("fetch", dock.fetchMock);
    const pending = dockProvider(creds).create({ timeoutMs: 60_000, egress: { mode: "allow-all" } });
    const assertion = expect(pending).rejects.toThrow(/did not become ready \(state: error\)/);
    await vi.runAllTimersAsync();
    await assertion;
    expect(dock.seen.some((s) => s.method === "DELETE")).toBe(true);
  });

  it("refuses paths outside the workdir", () => {
    expect(() => dockPath(WORKDIR, "../etc/passwd")).toThrow();
    expect(() => dockPath(WORKDIR, "/etc/passwd")).toThrow();
    expect(() => dockPath(WORKDIR, "a/../../b")).toThrow();
    expect(dockPath(WORKDIR, "./src/A.sol")).toBe(`${WORKDIR}/src/A.sol`);
    expect(() => dockWriteCommands(WORKDIR, [{ path: "../x", content: "" }])).toThrow();
  });

  it("quotes shell values safely", () => {
    expect(execFileSync("bash", ["-c", `printf %s ${shq("it's $HOME `id`")}`]).toString()).toBe("it's $HOME `id`");
  });
});
