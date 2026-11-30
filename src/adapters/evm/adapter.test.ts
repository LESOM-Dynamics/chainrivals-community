import { describe, it, expect, vi, afterEach } from "vitest";
import { evmAdapter } from "./adapter";

const USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const WETH = "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2";

describe("adapters/evm", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("exposes ecosystem metadata", () => {
    expect(evmAdapter.ecosystem.id).toBe("evm");
    expect(evmAdapter.ecosystem.label).toBe("EVM");
  });

  it("has a non-empty chain list with unique ids, all tagged evm", () => {
    const ids = evmAdapter.chains.map((c) => c.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    expect(evmAdapter.chains.every((c) => c.ecosystem === "evm")).toBe(true);
    expect(ids).toContain("1");
  });

  it.each([USDC, WETH, USDC.toLowerCase(), "0x0000000000000000000000000000000000000000"])(
    "accepts valid address %s",
    (addr) => {
      expect(evmAdapter.validateAddress(addr)).toEqual({ ok: true, normalized: addr });
    },
  );

  it("trims surrounding whitespace", () => {
    expect(evmAdapter.validateAddress(`  ${USDC}\n`)).toEqual({ ok: true, normalized: USDC });
  });

  it.each([
    "",
    "0x",
    USDC.slice(2), // missing 0x
    USDC.slice(0, -1), // 39 hex
    `${USDC}0`, // 41 hex
    "0xG0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", // non-hex
    "0XA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", // uppercase X prefix
    "vitalik.eth",
  ])("rejects invalid address %j with a hint", (addr) => {
    const v = evmAdapter.validateAddress(addr);
    expect(v.ok).toBe(false);
    expect(v.hint).toMatch(/0x \+ 40 hex/);
  });

  it("builds explorer urls for mapped chains", () => {
    expect(evmAdapter.explorerUrl(USDC, "1")).toBe(`https://etherscan.io/address/${USDC}`);
    expect(evmAdapter.explorerUrl(USDC, "8453")).toBe(`https://basescan.org/address/${USDC}`);
    expect(evmAdapter.explorerUrl(USDC, "42161")).toBe(`https://arbiscan.io/address/${USDC}`);
    expect(evmAdapter.explorerUrl(USDC, "11155111")).toBe(`https://sepolia.etherscan.io/address/${USDC}`);
  });

  it.each([
    ["84532", "https://sepolia.basescan.org"],
    ["421614", "https://sepolia.arbiscan.io"],
    ["80002", "https://amoy.polygonscan.com"],
    ["11155420", "https://sepolia-optimism.etherscan.io"],
    ["5042002", "https://explorer.testnet.arc.io"],
  ])("regression: testnet %s uses its own explorer (%s), not mainnet etherscan", (chainId, base) => {
    expect(evmAdapter.explorerUrl(USDC, chainId)).toBe(`${base}/address/${USDC}`);
  });

  it("regression: every registered chain has an explicit explorer mapping", () => {
    for (const chain of evmAdapter.chains) {
      if (chain.id === "1") continue;
      expect(evmAdapter.explorerUrl(USDC, chain.id)).not.toBe(`https://etherscan.io/address/${USDC}`);
    }
  });

  it("falls back to etherscan for unknown chain ids", () => {
    expect(evmAdapter.explorerUrl(USDC, "999999")).toBe(`https://etherscan.io/address/${USDC}`);
  });

  it("returns non-empty attack vectors with unique ids and params", () => {
    const vectors = evmAdapter.attackVectors();
    expect(vectors.length).toBeGreaterThan(0);
    expect(new Set(vectors.map((v) => v.id)).size).toBe(vectors.length);
    for (const v of vectors) {
      expect(v.name).toBeTruthy();
      expect(v.desc).toBeTruthy();
      expect(v.params.length).toBeGreaterThan(0);
    }
  });

  it("returns a trimmed, non-empty audit rule pack", () => {
    const pack = evmAdapter.auditRulePack();
    expect(pack).toBe(pack.trim());
    expect(pack).toMatch(/Reentrancy/);
    expect(pack).not.toMatch(/Arc-specific/);
  });

  it.each(["5042", "5042002"])("adds Arc's EVM differences to the rule pack on chain %s", (chainId) => {
    const pack = evmAdapter.auditRulePack(chainId);
    expect(pack).toMatch(/Reentrancy/);
    expect(pack).toMatch(/Arc-specific checks/);
    expect(pack).toMatch(/PREVRANDAO always returns 0/);
    expect(evmAdapter.auditRulePack("1")).not.toMatch(/Arc-specific/);
  });

  it("lists wallet connectors", () => {
    expect(evmAdapter.walletConnectors().map((w) => w.id)).toContain("metamask");
  });

  it("classify returns unknown for an unknown chain without fetching", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(evmAdapter.classify(USDC, "nope")).resolves.toBe("unknown");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetchProgram maps an Etherscan getsourcecode response via /api/explorer", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        status: "1",
        result: [
          {
            ContractName: "FiatTokenProxy",
            SourceCode: "pragma solidity 0.4.24;",
            CompilerVersion: "v0.4.24+commit.e67f0147",
            Proxy: "1",
            Implementation: "0x43506849D7C04F9138D1A2050bbF3A0c054402dd",
            ABI: "[]",
          },
        ],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const art = await evmAdapter.fetchProgram(USDC, "1");
    expect(fetchMock).toHaveBeenCalledWith("/api/explorer", expect.objectContaining({ method: "POST" }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      chainid: "1",
      action: "getsourcecode",
      address: USDC,
    });
    expect(art).toMatchObject({
      ok: true,
      name: "FiatTokenProxy",
      proxy: true,
      impl: "0x43506849D7C04F9138D1A2050bbF3A0c054402dd",
      abi: "[]",
    });
  });

  it("fetchProgram never throws and returns ok:false on network failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const art = await evmAdapter.fetchProgram(USDC, "1");
    expect(art.ok).toBe(false);
    expect(art.unavailableReason).toBeTruthy();
  });
});
