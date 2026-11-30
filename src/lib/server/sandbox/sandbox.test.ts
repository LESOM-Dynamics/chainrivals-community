import { afterEach, describe, expect, it, vi } from "vitest";
import { allowlist, isPrivateHost } from "./egress";
import { relayRpc, resolveRpcAccess, signRelayToken, verifyRelayToken } from "./rpcRelay";
import { toVercelPolicy } from "./providers/vercel";
import { toE2BNetwork } from "./providers/e2b";
import { toDaytonaNetwork } from "./providers/daytona";
import { sandboxFromEnv, validateSandboxCredentials } from "./registry";

afterEach(() => vi.unstubAllEnvs());

describe("egress", () => {
  it("dedupes allowlists and falls back to deny-all", () => {
    expect(allowlist("A.com", "a.com", undefined)).toEqual({ mode: "allowlist", domains: ["a.com"] });
    expect(allowlist()).toEqual({ mode: "deny-all" });
  });
  it("detects private hosts", () => {
    for (const h of ["localhost", "127.0.0.1", "10.1.2.3", "192.168.0.4", "172.20.1.1", "runner.local"]) expect(isPrivateHost(h)).toBe(true);
    for (const h of ["example.com", "172.15.0.1", "8.8.8.8"]) expect(isPrivateHost(h)).toBe(false);
  });
  it("maps policies to each provider's native format", () => {
    const p = allowlist("rpc.example.com");
    expect(toVercelPolicy(p)).toEqual({ allow: ["rpc.example.com"] });
    expect(toVercelPolicy({ mode: "deny-all" })).toBe("deny-all");
    expect(toE2BNetwork(p)).toEqual({ allowOut: ["rpc.example.com"], denyOut: ["0.0.0.0/0"] });
    expect(toE2BNetwork({ mode: "deny-all" })).toEqual({ allowOut: [], denyOut: ["0.0.0.0/0"] });
    expect(toDaytonaNetwork(p)).toEqual({ domainAllowList: "rpc.example.com" });
    expect(toDaytonaNetwork({ mode: "deny-all" })).toEqual({ networkBlockAll: true });
  });
});

describe("rpc relay", () => {
  it("signs and verifies run-scoped tokens with expiry", () => {
    vi.stubEnv("SANDBOX_RELAY_SECRET", "x".repeat(40));
    const t = signRelayToken("run-1", "1", 60, 1000)!;
    expect(verifyRelayToken(t, 1010)).toMatchObject({ r: "run-1", c: "1" });
    expect(verifyRelayToken(t, 2000)).toBeNull();
    expect(verifyRelayToken(t.replace(/.$/, (c) => (c === "A" ? "B" : "A")), 1010)).toBeNull();
  });

  it("chooses relay for public https apps and direct for localhost", () => {
    vi.stubEnv("SANDBOX_RELAY_SECRET", "x".repeat(40));
    vi.stubEnv("SANDBOX_RPC_URL_1", "https://eth.example-rpc.com/v2/KEY");
    vi.stubEnv("APP_URL", "https://app.chainrivals.test");
    const relay = resolveRpcAccess("1", "run-1");
    expect("error" in relay).toBe(false);
    if (!("error" in relay)) {
      expect(relay.mode).toBe("relay");
      expect(relay.egressHost).toBe("app.chainrivals.test");
      expect(relay.forkUrl).toMatch(/^https:\/\/app\.chainrivals\.test\/api\/sandbox\/rpc\//);
      expect(relay.forkUrl).not.toContain("KEY");
    }
    vi.stubEnv("APP_URL", "http://localhost:8080");
    const direct = resolveRpcAccess("1", "run-1");
    if (!("error" in direct)) {
      expect(direct.mode).toBe("direct");
      expect(direct.egressHost).toBe("eth.example-rpc.com");
    }
  });

  it("forwards read calls and blocks broadcasts, bad tokens and oversize batches", async () => {
    vi.stubEnv("SANDBOX_RELAY_SECRET", "x".repeat(40));
    vi.stubEnv("SANDBOX_RPC_URL_1", "https://upstream.test");
    const token = signRelayToken("run-2", "1")!;
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x10" }), { status: 200 })) as any;

    const ok = await relayRpc(token, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }), fetchImpl);
    expect(ok.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledWith("https://upstream.test", expect.objectContaining({ method: "POST" }));

    const send = await relayRpc(token, JSON.stringify({ jsonrpc: "2.0", id: 2, method: "eth_sendRawTransaction", params: ["0x00"] }), fetchImpl);
    expect(send.status).toBe(403);

    const batch = await relayRpc(token, JSON.stringify([{ id: 1, method: "eth_chainId" }, { id: 2, method: "anvil_setBalance" }]), fetchImpl);
    expect(batch.status).toBe(403);

    expect((await relayRpc("nope.nope", "{}", fetchImpl)).status).toBe(401);
    const big = Array.from({ length: 51 }, (_, i) => ({ id: i, method: "eth_chainId" }));
    expect((await relayRpc(token, JSON.stringify(big), fetchImpl)).status).toBe(400);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("provider registry", () => {
  it("validates credentials per provider", () => {
    expect(validateSandboxCredentials("vercel_sandbox", { token: "t" })).toMatch(/required/);
    expect(validateSandboxCredentials("vercel_sandbox", { token: "t", team_id: "team_1", project_id: "prj_1" })).toBeNull();
    expect(validateSandboxCredentials("e2b", {})).toMatch(/required/);
    expect(validateSandboxCredentials("railway_runner", { url: "https://r.up.railway.app", token: "short" })).toMatch(/24/);
    expect(validateSandboxCredentials("railway_runner", { url: "https://r.up.railway.app", token: "y".repeat(32) })).toBeNull();
    expect(validateSandboxCredentials("chainrivals_runner", { url: "not a url", token: "y".repeat(32) })).toMatch(/valid/);
  });
  it("picks env providers, honoring SANDBOX_PROVIDER", () => {
    vi.stubEnv("E2B_API_KEY", "e2b_x");
    vi.stubEnv("CHAINRIVALS_RUNNER_URL", "http://runner:8787");
    vi.stubEnv("CHAINRIVALS_RUNNER_TOKEN", "z".repeat(32));
    expect(sandboxFromEnv()?.id).toBe("chainrivals_runner");
    vi.stubEnv("SANDBOX_PROVIDER", "e2b");
    expect(sandboxFromEnv()?.id).toBe("e2b");
  });
});
