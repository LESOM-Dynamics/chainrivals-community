import { describe, it, expect, vi, afterEach } from "vitest";
import { stellarAdapter } from "./adapter";

// Circle USDC issuer account on Stellar mainnet
const USDC_ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
// Native XLM Stellar Asset Contract on mainnet
const XLM_SAC = "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA";

describe("adapters/stellar", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("exposes ecosystem metadata", () => {
    expect(stellarAdapter.ecosystem.id).toBe("stellar");
  });

  it("has a non-empty chain list with unique ids", () => {
    const ids = stellarAdapter.chains.map((c) => c.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(["stellar:mainnet", "stellar:testnet", "stellar:futurenet"]));
  });

  it.each([USDC_ISSUER, XLM_SAC])("accepts valid strkey %s", (addr) => {
    expect(stellarAdapter.validateAddress(addr)).toEqual({ ok: true, normalized: addr });
  });

  it("normalizes lowercase / padded input to uppercase", () => {
    expect(stellarAdapter.validateAddress(`  ${USDC_ISSUER.toLowerCase()} `)).toEqual({
      ok: true,
      normalized: USDC_ISSUER,
    });
  });

  it.each([
    "",
    USDC_ISSUER.slice(0, -1), // 55 chars
    `${USDC_ISSUER}A`, // 57 chars
    `S${USDC_ISSUER.slice(1)}`, // secret-seed prefix
    `M${USDC_ISSUER.slice(1)}`, // muxed prefix
    `G${USDC_ISSUER.slice(1, -1)}1`, // '1' is not base32
    `G${USDC_ISSUER.slice(1, -1)}8`, // '8' is not base32
    "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
  ])("rejects invalid address %j with a hint", (addr) => {
    const v = stellarAdapter.validateAddress(addr);
    expect(v.ok).toBe(false);
    expect(v.normalized).toBe(addr.trim());
    expect(v.hint).toMatch(/56 chars/);
  });

  it("classify is pure: G => wallet, C => contract", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(stellarAdapter.classify(USDC_ISSUER, "stellar:mainnet")).resolves.toBe("wallet");
    await expect(stellarAdapter.classify(XLM_SAC, "stellar:mainnet")).resolves.toBe("contract");
    await expect(stellarAdapter.classify(XLM_SAC.toLowerCase(), "stellar:mainnet")).resolves.toBe("contract");
    await expect(stellarAdapter.classify("SABC", "stellar:mainnet")).resolves.toBe("unknown");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("builds explorer urls per network and address kind", () => {
    expect(stellarAdapter.explorerUrl(USDC_ISSUER, "stellar:mainnet")).toBe(
      `https://stellar.expert/explorer/public/account/${USDC_ISSUER}`,
    );
    expect(stellarAdapter.explorerUrl(XLM_SAC, "stellar:mainnet")).toBe(
      `https://stellar.expert/explorer/public/contract/${XLM_SAC}`,
    );
    expect(stellarAdapter.explorerUrl(XLM_SAC, "stellar:testnet")).toBe(
      `https://stellar.expert/explorer/testnet/contract/${XLM_SAC}`,
    );
    expect(stellarAdapter.explorerUrl(USDC_ISSUER, "stellar:futurenet")).toBe(
      `https://stellar.expert/explorer/futurenet/account/${USDC_ISSUER}`,
    );
  });

  it("returns non-empty attack vectors and audit rule pack", () => {
    expect(stellarAdapter.attackVectors().length).toBeGreaterThan(0);
    expect(stellarAdapter.auditRulePack()).toMatch(/require_auth/);
  });

  it("fetchProgram rejects G accounts without hitting the network", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const art = await stellarAdapter.fetchProgram(USDC_ISSUER, "stellar:mainnet");
    expect(art.ok).toBe(false);
    expect(art.unavailableReason).toMatch(/must start with C/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetchProgram maps a successful explorer response for C contracts", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, name: "XLM SAC" }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const art = await stellarAdapter.fetchProgram(XLM_SAC, "stellar:mainnet");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      ecosystem: "stellar",
      chain: "stellar:mainnet",
      op: "getContractCode",
      address: XLM_SAC,
    });
    expect(art).toMatchObject({ ok: true, name: "XLM SAC", source: "", compiler: "soroban-sdk" });
    expect(art.unavailableReason).toBeTruthy();
  });
});
