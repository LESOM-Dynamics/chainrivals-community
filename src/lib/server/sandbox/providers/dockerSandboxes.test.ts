import { afterEach, describe, expect, it, vi } from "vitest";
import { dockerSandboxesHealth, dockerSandboxesProvider, setDockerSandboxesSdkForTests, toDockerNetworkPolicy } from "./dockerSandboxes";
import { createSandboxProvider, sandboxCandidatesFromEnv, validateSandboxCredentials, SANDBOX_PROVIDER_EGRESS } from "../registry";

function fakeSdk(opts: { failStart?: boolean; listError?: Error } = {}) {
  const calls: Record<string, any[]> = { create: [], run: [], write: [], delete: [], pat: [], ctor: [] };
  const sandbox = {
    name: "sandboxes/abc123",
    processes: {
      run: vi.fn(async (input: any, options?: any) => {
        calls.run.push({ input, options });
        const cmd = input.args.join(" ");
        if (cmd.includes('pwd')) return { exitCode: 0, stdout: "/root/work\n", stderr: "" };
        if (cmd.includes("exit 3")) return { exitCode: 3, stdout: "", stderr: "boom" };
        if (cmd.includes("slow")) throw Object.assign(new Error("deadline exceeded"), { name: "TimeoutError" });
        return { exitCode: 0, stdout: "ok", stderr: "", incomplete: false };
      }),
    },
    files: { write: vi.fn(async (path: string, content: string, input: any) => calls.write.push({ path, content, input })) },
    delete: vi.fn(async () => calls.delete.push(true)),
  };
  const accepted = {
    waitUntilRunning: vi.fn(async () => {
      if (opts.failStart) throw new Error("kit failed");
      return sandbox;
    }),
    delete: vi.fn(async () => calls.delete.push("accepted")),
  };
  class Sandboxes {
    constructor(o: any) {
      calls.ctor.push(o);
    }
    async create(o: any) {
      calls.create.push(o);
      return accepted;
    }
    async list() {
      if (opts.listError) throw opts.listError;
      return { items: [], nextPageToken: "" };
    }
  }
  const sdk = { Sandboxes, pat: (o: any) => (calls.pat.push(o), { kind: "pat" }) };
  setDockerSandboxesSdkForTests(async () => sdk as any);
  return { calls, sandbox };
}

afterEach(() => {
  setDockerSandboxesSdkForTests(null);
  for (const k of ["DOCKER_SANDBOXES_USERNAME", "DOCKER_SANDBOXES_TOKEN", "SANDBOX_PROVIDER"]) delete process.env[k];
});

const creds = { username: "kevin", token: "dckr_pat_x" };

describe("Docker Sandboxes provider", () => {
  it("maps egress to a Docker network policy", () => {
    expect(toDockerNetworkPolicy({ mode: "deny-all" })).toEqual({ mode: "denyAll" });
    expect(toDockerNetworkPolicy({ mode: "allow-all" })).toEqual({ mode: "allowAll" });
    expect(toDockerNetworkPolicy({ mode: "allowlist", domains: ["github.com", "relay.app:8443", "github.com"] })).toEqual({
      mode: "denyAll",
      allowNetworks: ["github.com:443", "relay.app:8443"],
    });
  });

  it("creates a microVM with the allowlist, runs commands, writes files and deletes", async () => {
    const { calls } = fakeSdk();
    const provider = dockerSandboxesProvider({ ...creds, org: "11111111-1111-1111-1111-111111111111" });
    expect(provider.egressEnforcement).toBe("static");
    const session = await provider.create({ timeoutMs: 600_000, egress: { mode: "allowlist", domains: ["github.com", "relay.example.com"] }, env: { A: "1" }, labels: { run: "r1" } });
    expect(calls.pat[0]).toEqual({ username: "kevin", personalAccessToken: "dckr_pat_x" });
    expect(calls.ctor[0].org).toBe("11111111-1111-1111-1111-111111111111");
    expect(calls.create[0]).toMatchObject({
      imageRef: "buildpack-deps:bookworm-curl",
      resources: "small",
      environment: { A: "1" },
      network: { policies: [{ mode: "denyAll", allowNetworks: ["github.com:443", "relay.example.com:443"] }] },
      lifecycle: { timeoutMs: 600_000 },
    });
    expect(session.workdir).toBe("/root/work");
    expect(session.id).toBe("sandboxes/abc123");

    await session.writeFiles([{ path: "src/Exploit.t.sol", content: "contract X {}" }, { path: ".cr/setup.sh", content: "echo", mode: 0o755 }]);
    expect(calls.write.map((w) => w.path)).toEqual(["/root/work/src/Exploit.t.sol", "/root/work/.cr/setup.sh"]);
    expect(calls.write[1].input).toEqual({ mode: 0o755 });

    const ok = await session.exec("forge test", { cwd: "proj", timeoutMs: 1000 });
    expect(ok).toMatchObject({ exitCode: 0, stdout: "ok" });
    const last = calls.run[calls.run.length - 1];
    expect(last.input).toMatchObject({ args: ["bash", "-lc", "forge test"], workingDir: "/root/work/proj" });
    expect(last.options).toEqual({ timeoutMs: 1000 });
    expect((await session.exec("exit 3")).exitCode).toBe(3);
    const slow = await session.exec("slow");
    expect(slow).toMatchObject({ exitCode: 124, timedOut: true });

    await session.destroy();
    expect(calls.delete).toEqual([true]);
  });

  it("uses a prepared image resource and deletes a sandbox that fails to start", async () => {
    const { calls } = fakeSdk({ failStart: true });
    await expect(dockerSandboxesProvider({ ...creds, image: "images/foundry", size: "medium" }).create({ timeoutMs: 1, egress: { mode: "deny-all" } })).rejects.toThrow(/did not start/);
    expect(calls.create[0]).toMatchObject({ image: "images/foundry", resources: "medium", lifecycle: { timeoutMs: 60_000 } });
    expect(calls.create[0].imageRef).toBeUndefined();
    expect(calls.delete).toEqual(["accepted"]);
  });

  it("health check explains token problems", async () => {
    fakeSdk();
    expect((await dockerSandboxesHealth(creds)).ok).toBe(true);
    fakeSdk({ listError: new Error("401 Unauthorized") });
    const bad = await dockerSandboxesHealth(creds);
    expect(bad.ok).toBe(false);
    expect(bad.message).toMatch(/Allow Cloud Sandboxes access/);
  });

  it("is wired into the registry and env fallback", () => {
    expect(SANDBOX_PROVIDER_EGRESS.docker_sandboxes).toBe("static");
    expect(validateSandboxCredentials("docker_sandboxes", {})).toMatch(/required/);
    expect(validateSandboxCredentials("docker_sandboxes", { ...creds, org: "acme" })).toMatch(/UUID/);
    expect(validateSandboxCredentials("docker_sandboxes", { ...creds, size: "huge" })).toMatch(/Size/);
    expect(validateSandboxCredentials("docker_sandboxes", creds)).toBeNull();
    expect(createSandboxProvider("docker_sandboxes", creds).id).toBe("docker_sandboxes");
    process.env.DOCKER_SANDBOXES_USERNAME = "kevin";
    process.env.DOCKER_SANDBOXES_TOKEN = "dckr_pat_x";
    process.env.SANDBOX_PROVIDER = "docker_sandboxes";
    expect(sandboxCandidatesFromEnv()[0]).toMatchObject({ id: "docker_sandboxes", credentials: { username: "kevin" } });
  });
});
