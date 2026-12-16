import { afterEach, describe, expect, it, vi } from "vitest";
import { evmAdapter } from "./adapter";

const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
afterEach(() => vi.unstubAllGlobals());

describe("EVM source lookup", () => {
  it("verified source", async () => {
    vi.stubGlobal("fetch", reply(200, { status: "1", result: [{ ContractName: "FiatTokenProxy", SourceCode: "contract X {}", CompilerVersion: "v0.4.24", Proxy: "1" }] }));
    const p = await evmAdapter.fetchProgram("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", "1");
    expect(p).toMatchObject({ ok: true, name: "FiatTokenProxy", proxy: true });
    expect(p.lookupFailed).toBeFalsy();
  });

  it("the explorer says the source is not verified", async () => {
    vi.stubGlobal("fetch", reply(200, { status: "1", result: [{ ContractName: "", SourceCode: "", ABI: "Contract source code not verified" }] }));
    const p = await evmAdapter.fetchProgram("0x1111111111111111111111111111111111111111", "1");
    expect(p).toMatchObject({ ok: false, unavailableReason: "The contract's source code is not verified on the block explorer." });
    expect(p.lookupFailed).toBeFalsy();
  });

  it("an explorer outage or rate limit is not reported as unverified", async () => {
    vi.stubGlobal("fetch", reply(502, { error: "Max rate limit reached", code: "rate_limited" }));
    const p = await evmAdapter.fetchProgram("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", "1");
    expect(p.lookupFailed).toBe(true);
    expect(p.unavailableReason).toMatch(/could not be reached/);
    expect(p.unavailableReason).not.toMatch(/not verified/);
  });

  it("an explorer that is not set up says so, without operator detail", async () => {
    vi.stubGlobal("fetch", reply(503, { error: "Explorer is not configured. Add ETHERSCAN_API_KEY to .env.local.", code: "not_configured" }));
    const p = await evmAdapter.fetchProgram("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", "1");
    expect(p).toMatchObject({ lookupFailed: true, unavailableReason: "Block explorer access is not set up on this server." });
  });
});
