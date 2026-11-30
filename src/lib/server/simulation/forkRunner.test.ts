import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { runForkSimulation, isForkSimConfigured } from "./forkRunner";

const originalEnv: Record<string, string | undefined> = {};

function stubEnv(key: string, value: string | undefined) {
  originalEnv[key] = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

function restoreEnv() {
  for (const key of Object.keys(originalEnv)) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
}

describe("runForkSimulation", () => {
  beforeEach(() => {
    stubEnv("TENDERLY_ACCESS_KEY", undefined);
    stubEnv("TENDERLY_ACCOUNT_SLUG", undefined);
    stubEnv("TENDERLY_PROJECT_SLUG", undefined);
    stubEnv("EVM_FORK_RPC_URL", undefined);
  });

  afterEach(() => {
    restoreEnv();
    vi.restoreAllMocks();
  });

  it("reports not configured when no fork backend is set", () => {
    expect(isForkSimConfigured()).toBe(false);
  });

  it("rejects missing authorization", async () => {
    stubEnv("EVM_FORK_RPC_URL", "http://127.0.0.1:8545");
    const result = await runForkSimulation({
      address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
      chainId: "1",
      vectorId: "access_control",
      params: {},
    });
    expect(result.ok).toBe(false);
    expect(result.outcome).toBe("error");
    expect(result.error).toMatch(/authorized|Authorization|Invalid/i);
  });

  it("rejects non-EVM chain ids", async () => {
    stubEnv("EVM_FORK_RPC_URL", "http://127.0.0.1:8545");
    const result = await runForkSimulation({
      address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
      chainId: "solana:mainnet",
      vectorId: "access_control",
      params: {},
      authorized: true,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/EVM/i);
  });

  it("runs access_control harness against a mocked fork RPC", async () => {
    stubEnv("EVM_FORK_RPC_URL", "http://127.0.0.1:8545");

    global.fetch = vi.fn(async (_url: any, init?: any) => {
      const body = JSON.parse(init?.body || "{}");
      if (body.method === "eth_chainId") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x1" }), { status: 200 });
      }
      if (body.method === "anvil_setBalance" || body.method === "tenderly_setBalance") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: null }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (body.method === "eth_call") {
        // Simulate privileged call succeeding (vulnerable)
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (body.method === "eth_blockNumber") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x10" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (body.method === "eth_getBalance") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x0" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: null }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as any;

    const result = await runForkSimulation({
      address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
      chainId: "1",
      vectorId: "access_control",
      params: { targetFn: "pause" },
      authorized: true,
    });

    expect(result.backend).toBe("fork-rpc");
    expect(result.vectorId).toBe("access_control");
    expect(["vulnerable", "not_reproduced", "inconclusive"]).toContain(result.outcome);
    expect(result.disclaimer).toMatch(/Fork only/i);
    expect(result.txsSimulated).toBeGreaterThanOrEqual(1);
  });

  it("runs reentrancy harness probe against a mocked fork RPC", async () => {
    stubEnv("EVM_FORK_RPC_URL", "http://127.0.0.1:8545");
    let callCount = 0;

    global.fetch = vi.fn(async (_url: any, init?: any) => {
      const body = JSON.parse(init?.body || "{}");
      if (body.method === "eth_chainId") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x1" }), { status: 200 });
      }
      if (body.method === "anvil_setBalance") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: null }), { status: 200 });
      }
      if (body.method === "eth_blockNumber") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x20" }), { status: 200 });
      }
      if (body.method === "eth_getBalance") {
        // target starts with 1 eth, attacker gains after calls
        callCount += 1;
        const value = callCount <= 2 ? "0xde0b6b3a7640000" : "0x0";
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: value }), { status: 200 });
      }
      if (body.method === "eth_call") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { message: "execution reverted" } }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: null }), { status: 200 });
    }) as any;

    const result = await runForkSimulation({
      address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
      chainId: "1",
      vectorId: "reentrancy",
      params: { targetFn: "withdraw" },
      authorized: true,
    });

    expect(result.ok).toBe(true);
    expect(result.outcome).toBe("not_reproduced");
    expect(result.capability).toBe("probe");
    expect(result.callTrace.length).toBeGreaterThan(0);
  });

  function forkOf(chainIdHex: string) {
    return vi.fn(async (_url: any, init?: any) => {
      const body = JSON.parse(init?.body || "{}");
      const result = body.method === "eth_chainId" ? chainIdHex : body.method === "eth_blockNumber" ? "0x10" : body.method === "eth_getBalance" ? "0x0" : body.method === "eth_call" ? "0x" : null;
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { status: 200 });
    }) as any;
  }

  it("refuses to simulate a chain the fork RPC is not a fork of", async () => {
    stubEnv("EVM_FORK_RPC_URL", "http://127.0.0.1:8545");
    global.fetch = forkOf("0x1");
    const result = await runForkSimulation({
      address: "0x3600000000000000000000000000000000000000",
      chainId: "5042",
      vectorId: "access_control",
      params: { targetFn: "pause" },
      authorized: true,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/fork of chain 1, not 5042/);
  });

  it("adds the Arc semantics caveat to Arc simulations", async () => {
    stubEnv("EVM_FORK_RPC_URL", "http://127.0.0.1:8545");
    global.fetch = forkOf("0x13b2");
    const result = await runForkSimulation({
      address: "0x3600000000000000000000000000000000000000",
      chainId: "5042",
      vectorId: "access_control",
      params: { targetFn: "pause" },
      authorized: true,
    });
    expect(result.error).toBeUndefined();
    expect(result.notes.some((n) => /arc-anvil/.test(n))).toBe(true);
  });
});
