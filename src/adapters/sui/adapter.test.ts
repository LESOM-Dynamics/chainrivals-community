import { describe, it, expect, vi, afterEach } from "vitest";
import { suiAdapter } from "./adapter";

// Sui framework package (short + long) and Circle native USDC package on mainnet
const SUI_FRAMEWORK = "0x2";
const SUI_FRAMEWORK_LONG = "0x0000000000000000000000000000000000000000000000000000000000000002";
const USDC_PACKAGE = "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7";

describe("adapters/sui", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("exposes ecosystem metadata", () => {
    expect(suiAdapter.ecosystem.id).toBe("sui");
  });

  it("has a non-empty chain list with unique ids", () => {
    const ids = suiAdapter.chains.map((c) => c.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(["sui:mainnet", "sui:testnet"]);
  });

  it.each([SUI_FRAMEWORK, SUI_FRAMEWORK_LONG, USDC_PACKAGE])("accepts valid address %s", (addr) => {
    expect(suiAdapter.validateAddress(addr)).toEqual({ ok: true, normalized: addr });
  });

  it("trims whitespace", () => {
    expect(suiAdapter.validateAddress(`\t${USDC_PACKAGE} `)).toEqual({ ok: true, normalized: USDC_PACKAGE });
  });

  it.each([
    "",
    "0x",
    USDC_PACKAGE.slice(2),
    `${USDC_PACKAGE}0`,
    "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900eg",
    `${USDC_PACKAGE}::usdc::USDC`,
  ])("rejects invalid address %j with a hint", (addr) => {
    const v = suiAdapter.validateAddress(addr);
    expect(v.ok).toBe(false);
    expect(v.hint).toMatch(/64 hex/);
  });

  it("builds a mainnet explorer url", () => {
    expect(suiAdapter.explorerUrl(USDC_PACKAGE, "sui:mainnet")).toBe(
      `https://suiscan.xyz/mainnet/object/${USDC_PACKAGE}`,
    );
  });

  it("regression: testnet explorer url uses the testnet path, not mainnet + query", () => {
    expect(suiAdapter.explorerUrl(SUI_FRAMEWORK, "sui:testnet")).toBe(
      `https://suiscan.xyz/testnet/object/${SUI_FRAMEWORK}`,
    );
  });

  it("lists wallet connectors including Slush (formerly Sui Wallet)", () => {
    const connectors = suiAdapter.walletConnectors();
    expect(connectors).toContainEqual({ id: "slush", name: "Slush", installUrl: "https://slush.app" });
    expect(connectors.map((c) => c.id)).not.toContain("sui-wallet");
  });

  it("returns non-empty attack vectors and audit rule pack", () => {
    expect(suiAdapter.attackVectors().length).toBeGreaterThan(0);
    expect(suiAdapter.auditRulePack()).toMatch(/Object ownership/);
  });

  it("classify maps explorer getPackage responses", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: false }) })
      .mockRejectedValueOnce(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);

    await expect(suiAdapter.classify(USDC_PACKAGE, "sui:mainnet")).resolves.toBe("contract");
    await expect(suiAdapter.classify(SUI_FRAMEWORK, "sui:mainnet")).resolves.toBe("wallet");
    await expect(suiAdapter.classify(SUI_FRAMEWORK, "sui:mainnet")).resolves.toBe("unknown");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      ecosystem: "sui",
      chain: "sui:mainnet",
      op: "getPackage",
      address: USDC_PACKAGE,
    });
  });
});
