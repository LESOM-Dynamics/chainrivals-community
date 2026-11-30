import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: any[] = [];
const fakeCmd = (exitCode = 0, out = "") => ({ exitCode, stdout: async () => out, stderr: async () => "" });

vi.mock("@vercel/sandbox", () => ({
  Sandbox: {
    create: vi.fn(async (opts: any) => {
      calls.push(["vercel.create", opts]);
      return {
        name: "sbx_v",
        writeFiles: vi.fn(async (f: any) => calls.push(["vercel.writeFiles", f])),
        runCommand: vi.fn(async (p: any) => { calls.push(["vercel.run", p]); return fakeCmd(0, "hello"); }),
        update: vi.fn(async (p: any) => calls.push(["vercel.update", p])),
        stop: vi.fn(async () => calls.push(["vercel.stop"])),
      };
    }),
  },
}));

vi.mock("e2b", () => ({
  Sandbox: {
    create: vi.fn(async (...args: any[]) => {
      calls.push(["e2b.create", ...args]);
      return {
        sandboxId: "sbx_e",
        commands: {
          run: vi.fn(async (cmd: string, o: any) => {
            calls.push(["e2b.run", cmd, o]);
            if (cmd === "false") throw Object.assign(new Error("exit"), { exitCode: 1, stdout: "", stderr: "boom" });
            return { exitCode: 0, stdout: "ok", stderr: "" };
          }),
        },
        files: { write: vi.fn(async (f: any) => calls.push(["e2b.write", f])) },
        updateNetwork: vi.fn(async (n: any) => calls.push(["e2b.updateNetwork", n])),
        kill: vi.fn(async () => calls.push(["e2b.kill"])),
      };
    }),
  },
}));

vi.mock("@daytonaio/sdk", () => ({
  Daytona: vi.fn().mockImplementation((cfg: any) => ({
    create: vi.fn(async (params: any) => {
      calls.push(["daytona.create", cfg, params]);
      return {
        id: "sbx_d",
        getUserHomeDir: async () => "/home/daytona",
        process: { executeCommand: vi.fn(async (...a: any[]) => { calls.push(["daytona.exec", ...a]); return { exitCode: 0, result: "out" }; }) },
        fs: { uploadFiles: vi.fn(async (f: any) => calls.push(["daytona.upload", f])) },
        delete: vi.fn(async () => calls.push(["daytona.delete"])),
      };
    }),
  })),
}));

import { vercelSandboxProvider } from "./vercel";
import { e2bProvider } from "./e2b";
import { daytonaProvider } from "./daytona";

const spec = { timeoutMs: 600_000, egress: { mode: "allowlist" as const, domains: ["github.com"] }, env: { A: "1" } };

beforeEach(() => { calls.length = 0; });

describe("Vercel Sandbox driver", () => {
  it("creates with credentials + network policy, runs bash, tightens egress, stops", async () => {
    const s = await vercelSandboxProvider({ token: "tok", teamId: "team_1", projectId: "prj_1" }).create(spec);
    await s.writeFiles([{ path: "a.txt", content: "x" }]);
    const r = await s.exec("echo hello", { cwd: "sub", env: { B: "2" } });
    await s.setEgress!({ mode: "allowlist", domains: ["relay.example.com"] });
    await s.destroy();
    expect(calls[0][1]).toMatchObject({ token: "tok", teamId: "team_1", projectId: "prj_1", timeout: 600_000, networkPolicy: { allow: ["github.com"] }, env: { A: "1" } });
    expect(calls[1][1]).toEqual([{ path: "/vercel/sandbox/a.txt", content: "x", mode: undefined }]);
    expect(calls[2][1]).toMatchObject({ cmd: "bash", args: ["-c", "echo hello"], cwd: "/vercel/sandbox/sub", env: { B: "2" } });
    expect(r).toMatchObject({ exitCode: 0, stdout: "hello" });
    expect(calls[3]).toEqual(["vercel.update", { networkPolicy: { allow: ["relay.example.com"] } }]);
    expect(calls[4]).toEqual(["vercel.stop"]);
  });
});

describe("E2B driver", () => {
  it("passes template + deny-by-default network, maps CommandExitError, updates network", async () => {
    const s = await e2bProvider({ apiKey: "e2b_k", template: "foundry" }).create(spec);
    expect(calls[0]).toEqual(["e2b.create", "foundry", expect.objectContaining({ apiKey: "e2b_k", timeoutMs: 600_000, network: { allowOut: ["github.com"], denyOut: ["0.0.0.0/0"] } })]);
    const fail = await s.exec("false");
    expect(fail).toMatchObject({ exitCode: 1, stderr: "boom" });
    await s.writeFiles([{ path: "t/x.sol", content: "c" }]);
    expect(calls.find((c) => c[0] === "e2b.write")[1]).toEqual([{ path: "/home/user/work/t/x.sol", data: "c" }]);
    await s.setEgress!({ mode: "deny-all" });
    expect(calls.find((c) => c[0] === "e2b.updateNetwork")[1]).toEqual({ allowOut: [], denyOut: ["0.0.0.0/0"] });
    await s.destroy();
    expect(calls.at(-1)).toEqual(["e2b.kill"]);
  });
});

describe("Daytona driver", () => {
  it("creates ephemeral with a domain allowlist and quotes commands", async () => {
    const p = daytonaProvider({ apiKey: "dk", target: "eu", image: "ghcr.io/x/foundry:1" });
    expect(p.egressEnforcement).toBe("static");
    const s = await p.create(spec);
    const create = calls.find((c) => c[0] === "daytona.create");
    expect(create[1]).toMatchObject({ apiKey: "dk", target: "eu" });
    expect(create[2]).toMatchObject({ ephemeral: true, domainAllowList: "github.com", image: "ghcr.io/x/foundry:1", envVars: { A: "1" } });
    expect(s.workdir).toBe("/home/daytona/work");
    expect(s.setEgress).toBeUndefined();
    await s.exec("echo 'hi'", { timeoutMs: 5000 });
    const exec = calls.filter((c) => c[0] === "daytona.exec").at(-1);
    expect(exec[1]).toBe(`bash -c 'echo '\\''hi'\\'''`);
    expect(exec[2]).toBe("/home/daytona/work");
    expect(exec[4]).toBe(5);
  });
});
