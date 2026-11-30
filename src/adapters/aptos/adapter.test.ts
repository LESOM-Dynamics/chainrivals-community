import { describe, it, expect, vi, afterEach } from "vitest";
import { aptosAdapter } from "./adapter";

// Aptos framework account, short and long form
const FRAMEWORK_SHORT = "0x1";
const FRAMEWORK_LONG = "0x0000000000000000000000000000000000000000000000000000000000000001";

describe("adapters/aptos", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("exposes ecosystem metadata", () => {
    expect(aptosAdapter.ecosystem.id).toBe("aptos");
  });

  it("has a non-empty chain list with unique ids", () => {
    const ids = aptosAdapter.chains.map((c) => c.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(["aptos:mainnet", "aptos:testnet"]);
  });

  it.each([FRAMEWORK_SHORT, "0x3", FRAMEWORK_LONG, FRAMEWORK_LONG.toUpperCase().replace("0X", "0x")])(
    "accepts valid address %s",
    (addr) => {
      expect(aptosAdapter.validateAddress(addr)).toEqual({ ok: true, normalized: addr });
    },
  );

  it.each([
    "",
    "0x",
    "1",
    FRAMEWORK_LONG.slice(2), // missing 0x
    `${FRAMEWORK_LONG}1`, // 65 hex
    "0xzz",
    "0x1::coin::CoinStore",
  ])("rejects invalid address %j with a hint", (addr) => {
    const v = aptosAdapter.validateAddress(addr);
    expect(v.ok).toBe(false);
    expect(v.hint).toMatch(/64 hex/);
  });

  it("builds explorer urls with network param", () => {
    expect(aptosAdapter.explorerUrl(FRAMEWORK_SHORT, "aptos:mainnet")).toBe(
      "https://explorer.aptoslabs.com/account/0x1?network=mainnet",
    );
    expect(aptosAdapter.explorerUrl(FRAMEWORK_SHORT, "aptos:testnet")).toBe(
      "https://explorer.aptoslabs.com/account/0x1?network=testnet",
    );
  });

  it("returns non-empty attack vectors and audit rule pack", () => {
    expect(aptosAdapter.attackVectors().length).toBeGreaterThan(0);
    expect(aptosAdapter.auditRulePack()).toMatch(/Capabilities/);
  });

  it("classify returns unknown for an unknown chain without fetching", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(aptosAdapter.classify(FRAMEWORK_SHORT, "aptos:nope")).resolves.toBe("unknown");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetchProgram posts getModules to /api/explorer and maps the result", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, name: "aptos_framework", abi: "{}" }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const art = await aptosAdapter.fetchProgram(FRAMEWORK_SHORT, "aptos:mainnet");
    expect(fetchMock).toHaveBeenCalledWith("/api/explorer", expect.objectContaining({ method: "POST" }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      ecosystem: "aptos",
      chain: "aptos:mainnet",
      op: "getModules",
      address: FRAMEWORK_SHORT,
    });
    expect(art).toMatchObject({ ok: true, name: "aptos_framework", compiler: "move", abi: "{}" });
  });
});
