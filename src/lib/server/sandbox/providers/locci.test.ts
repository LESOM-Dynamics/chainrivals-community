import { afterEach, describe, expect, it, vi } from "vitest";
import { locciCommand, locciHealth, locciPoolBoxName, locciProvider } from "./locci";
import { failoverCandidates, failoverMode, type SandboxCandidate } from "../failover";
import { createSandboxProvider, sandboxCandidatesFromEnv, sandboxFromEnv, validateSandboxCredentials } from "../registry";
import type { SandboxProvider } from "../types";

afterEach(() => vi.unstubAllEnvs());

type Call = { method: string; path: string; body?: any; auth?: string };

/** Minimal Locci API fake: records calls, answers like Locci's {success,data} envelopes. */
function fakeLocci(opts: { boxes?: any[]; createStatus?: number; exec?: (cmd: string) => any } = {}) {
  const calls: Call[] = [];
  const boxes = [...(opts.boxes || [])];
  let n = 0;
  const ok = (data: unknown, status = 200) => new Response(JSON.stringify({ success: true, data }), { status });
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const c: Call = { method: init.method || "GET", path: u.pathname + u.search, body: init.body ? JSON.parse(String(init.body)) : undefined, auth: (init.headers as any)?.Authorization };
    calls.push(c);
    if (u.pathname === "/health") return new Response("{}", { status: 200 });
    if (c.path === "/api/boxes" && c.method === "GET") return ok(boxes);
    if (c.path === "/api/boxes" && c.method === "POST") {
      if (c.body.box_id) {
        const b = boxes.find((x) => x.box_id === c.body.box_id);
        return b ? ok({ ...b, status: "running" }) : new Response(JSON.stringify({ success: false, error: "No such box" }), { status: 404 });
      }
      if (opts.createStatus) return new Response(JSON.stringify({ success: false, error: "Maximum concurrent boxes reached." }), { status: opts.createStatus });
      const b = { box_id: `box_new_${++n}`, name: c.body.name, status: "running" };
      boxes.push(b);
      return ok(b, 201);
    }
    if (c.path.endsWith("/exec")) return ok({ exit_code: 0, stdout: "out", stderr: "", duration_ms: 5, timed_out: false, ...(opts.exec?.(c.body.command) || {}) });
    if (c.path.endsWith("/files")) return ok({ path: c.body.path, size: 1 });
    if (c.method === "DELETE") return ok({ status: "removed" });
    return new Response(JSON.stringify({ success: false, error: "not found" }), { status: 404 });
  }) as unknown as typeof fetch;
  return { calls, boxes, fetchImpl };
}

const spec = { timeoutMs: 60_000, egress: { mode: "allow-all" as const }, env: { A: "1" } };

describe("Locci provider", () => {
  it("reports open egress honestly and requires the relay on Locci Cloud only", () => {
    const cloud = locciProvider({ apiKey: "k" }, "locci");
    const self = locciProvider({ apiKey: "k", apiUrl: "https://locci.example" }, "locci_self_hosted");
    expect(cloud.egressEnforcement).toBe("none");
    expect(cloud.requiresRelay).toBe(true);
    expect(self.requiresRelay).toBe(false);
  });

  it("creates one pooled box per customer, named from a hash of the pool key", async () => {
    const api = fakeLocci();
    const p = locciProvider({ apiKey: "lk", apiUrl: "https://l.test", fetchImpl: api.fetchImpl });
    const s = await p.create({ ...spec, poolKey: "org-1" });
    const create = api.calls.find((c) => c.method === "POST" && c.path === "/api/boxes")!;
    expect(create.body).toEqual({ name: locciPoolBoxName("org-1") });
    expect(create.body.name).not.toContain("org-1");
    expect(create.auth).toBe("Bearer lk");
    expect(s.reused).toBe(false);
    expect(s.cacheDir).toBe("/workspace/.cr-cache");
    expect(s.workdir).toMatch(/^\/workspace\/runs\/[0-9a-f-]{36}$/);
    // prep makes the run dir and sweeps stale ones
    expect(api.calls.find((c) => c.path.endsWith("/exec"))!.body.command).toMatch(/mkdir -p .*find .*-mmin \+90/);
  });

  it("reattaches to the customer's existing box (warm pool)", async () => {
    const api = fakeLocci({ boxes: [{ box_id: "box_warm", name: locciPoolBoxName("org-1"), status: "stopped" }, { box_id: "box_other", name: locciPoolBoxName("org-2"), status: "running" }] });
    const p = locciProvider({ apiKey: "k", fetchImpl: api.fetchImpl });
    const s = await p.create({ ...spec, poolKey: "org-1" });
    expect(s.id).toBe("box_warm");
    expect(s.reused).toBe(true);
    expect(api.calls.filter((c) => c.method === "POST" && c.path === "/api/boxes").map((c) => c.body)).toEqual([{ box_id: "box_warm" }]);
  });

  it("creates a new pooled box if the listed one is gone by reattach time", async () => {
    const api = fakeLocci();
    const listed = [{ box_id: "box_gone", name: locciPoolBoxName("org-1"), status: "stopped" }];
    const fetchImpl = (async (url: string, init?: RequestInit) =>
      new URL(url).pathname === "/api/boxes" && (init?.method || "GET") === "GET"
        ? new Response(JSON.stringify({ success: true, data: listed }))
        : api.fetchImpl(url, init)) as unknown as typeof fetch;
    const s = await locciProvider({ apiKey: "k", fetchImpl }).create({ ...spec, poolKey: "org-1" });
    expect(s.id).toMatch(/^box_new_/);
    expect(s.reused).toBe(false);
  });

  it("exec: cd + env + bash -c, timeout clamped to Locci's limit, result mapped", async () => {
    const api = fakeLocci({ exec: (cmd) => (cmd.includes("forge") ? { exit_code: 124, timed_out: true, stdout: "x" } : {}) });
    const s = await locciProvider({ apiKey: "k", fetchImpl: api.fetchImpl, pool: false }).create(spec);
    const r = await s.exec("forge test", { cwd: "sub", env: { CR_FORK_URL: "https://relay/x" }, timeoutMs: 9_999_000 });
    const body = api.calls.filter((c) => c.path.endsWith("/exec")).pop()!.body;
    expect(body.timeout).toBe(600);
    expect(body.command).toBe(`cd '${s.workdir}/sub' && env A='1' CR_FORK_URL='https://relay/x' bash -c 'forge test'`);
    expect(r).toMatchObject({ exitCode: 124, timedOut: true, stdout: "x" });
  });

  it("writes files as base64 to absolute paths and applies modes", async () => {
    const api = fakeLocci();
    const s = await locciProvider({ apiKey: "k", fetchImpl: api.fetchImpl, pool: false }).create(spec);
    await s.writeFiles([{ path: ".cr/setup.sh", content: "echo hi", mode: 0o755 }, { path: "foundry.toml", content: "x" }]);
    const puts = api.calls.filter((c) => c.method === "PUT");
    expect(puts[0].body).toEqual({ path: `${s.workdir}/.cr/setup.sh`, content: Buffer.from("echo hi").toString("base64"), encoding: "base64" });
    const chmod = api.calls.filter((c) => c.path.endsWith("/exec")).pop()!.body.command;
    expect(chmod).toMatch(/bash -c 'chmod 755 /);
    expect(chmod).toContain(`${s.workdir}/.cr/setup.sh`);
  });

  it("destroy: pooled keeps the box and removes only the run dir; unpooled deletes the box", async () => {
    const a = fakeLocci();
    const pooled = await locciProvider({ apiKey: "k", fetchImpl: a.fetchImpl }).create({ ...spec, poolKey: "org" });
    await pooled.destroy();
    expect(a.calls.some((c) => c.method === "DELETE")).toBe(false);
    const rm = a.calls.filter((c) => c.path.endsWith("/exec")).pop()!.body.command;
    expect(rm).toMatch(/bash -c 'rm -rf /);
    expect(rm).toContain(pooled.workdir);

    const b = fakeLocci();
    const once = await locciProvider({ apiKey: "k", fetchImpl: b.fetchImpl, pool: false }).create({ ...spec, poolKey: "org" });
    await once.destroy();
    expect(b.calls.some((c) => c.method === "DELETE" && c.path === `/api/boxes/${once.id}`)).toBe(true);
  });

  it("surfaces Locci capacity and auth errors from create (so failover can move on)", async () => {
    const full = fakeLocci({ createStatus: 503 });
    await expect(locciProvider({ apiKey: "k", fetchImpl: full.fetchImpl, pool: false }).create(spec)).rejects.toThrow(/Maximum concurrent boxes/);
    const denied = (async () => new Response(JSON.stringify({ success: false, error: "bad" }), { status: 401 })) as unknown as typeof fetch;
    await expect(locciProvider({ apiKey: "k", fetchImpl: denied }).create({ ...spec, poolKey: "o" })).rejects.toThrow(/rejected the API key/);
  });

  it("health checks the API and the key", async () => {
    const api = fakeLocci({ boxes: [{ box_id: "b1", name: locciPoolBoxName("x"), status: "running" }] });
    expect(await locciHealth({ apiKey: "k", fetchImpl: api.fetchImpl })).toEqual({ ok: true, message: expect.stringMatching(/1 box\(es\), 1 warm/) });
  });

  it("quotes commands safely", () => {
    expect(locciCommand("echo 'a'", "/w", { X: "it's" })).toBe(`cd '/w' && env X='it'\\''s' bash -c 'echo '\\''a'\\'''`);
    expect(() => locciCommand("x", "/w", { "BAD-NAME": "1" })).toThrow();
  });
});

describe("failover", () => {
  const cand = (id: SandboxCandidate["providerId"], egressEnforcement: SandboxProvider["egressEnforcement"]): SandboxCandidate => ({
    providerId: id,
    source: "connector",
    provider: { id, name: id, egressEnforcement, create: async () => { throw new Error("x"); } },
  });

  it("safe mode only falls back to equal or stronger egress control", () => {
    const e2b = cand("e2b", "dynamic");
    const others = [cand("daytona", "static"), cand("vercel_sandbox", "dynamic"), cand("locci", "none")];
    expect(failoverCandidates(e2b, others, "safe").map((c) => c.providerId)).toEqual(["vercel_sandbox"]);
    const locci = cand("locci", "none");
    expect(failoverCandidates(locci, [cand("locci_self_hosted", "none"), cand("e2b", "dynamic")], "safe").map((c) => c.providerId)).toEqual(["locci_self_hosted", "e2b"]);
  });

  it("any / off modes and env parsing", () => {
    const e2b = cand("e2b", "dynamic");
    expect(failoverCandidates(e2b, [cand("locci", "none")], "any")).toHaveLength(1);
    expect(failoverCandidates(e2b, [cand("vercel_sandbox", "dynamic")], "off")).toHaveLength(0);
    expect(failoverMode(undefined)).toBe("safe");
    expect(failoverMode("off")).toBe("off");
    expect(failoverMode("ANY")).toBe("any");
  });
});

describe("registry: Locci", () => {
  it("validates credentials", () => {
    expect(validateSandboxCredentials("locci", {})).toMatch(/API key/);
    expect(validateSandboxCredentials("locci", { api_key: "k" })).toBeNull();
    expect(validateSandboxCredentials("locci_self_hosted", { api_key: "k" })).toMatch(/URL/);
    expect(validateSandboxCredentials("locci_self_hosted", { api_key: "k", url: "not a url" })).toMatch(/valid URL/);
    expect(validateSandboxCredentials("locci_self_hosted", { api_key: "k", url: "https://locci.example" })).toBeNull();
  });

  it("builds providers from connector credentials", () => {
    const p = createSandboxProvider("locci_self_hosted", { api_key: "k", url: "https://locci.example", pool: "off" });
    expect(p.id).toBe("locci_self_hosted");
    expect(p.name).toMatch(/self-hosted/);
  });

  it("reads Locci from env and lists every env provider for failover", () => {
    vi.stubEnv("LOCCI_API_KEY", "lk");
    vi.stubEnv("LOCCI_SELF_HOSTED_URL", "https://locci.example");
    vi.stubEnv("LOCCI_SELF_HOSTED_API_KEY", "lk2");
    vi.stubEnv("SANDBOX_PROVIDER", "locci_self_hosted");
    expect(sandboxCandidatesFromEnv().map((c) => c.id)).toEqual(["locci_self_hosted", "locci"]);
    expect(sandboxFromEnv()?.id).toBe("locci_self_hosted");
  });
});
