import { describe, it, expect, vi, afterEach } from "vitest";
import { nearAdapter } from "./adapter";

// Ref Finance v2 contract and USDC (native) implicit account on NEAR mainnet
const REF_FINANCE = "v2.ref-finance.near";
const USDC_IMPLICIT = "17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1";

describe("adapters/near", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("exposes ecosystem metadata", () => {
    expect(nearAdapter.ecosystem.id).toBe("near");
  });

  it("has a non-empty chain list with unique ids", () => {
    const ids = nearAdapter.chains.map((c) => c.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(["near:mainnet", "near:testnet"]);
  });

  it.each([REF_FINANCE, "wrap.near", "aurora", "token.sweat", "app_1.alice.testnet", USDC_IMPLICIT])(
    "accepts valid account %s",
    (addr) => {
      expect(nearAdapter.validateAddress(addr)).toEqual({ ok: true, normalized: addr });
    },
  );

  it.each([
    "",
    "a", // too short
    "a".repeat(65), // too long
    "-alice.near", // leading separator
    "alice-.near", // trailing separator
    "alice..near", // empty label
    "alice.near.", // trailing dot
    ".near", // leading dot
    "alice@near",
    "alice near",
  ])("rejects invalid account %j with a hint", (addr) => {
    const v = nearAdapter.validateAddress(addr);
    expect(v.ok).toBe(false);
    expect(v.hint).toMatch(/alice\.near/);
  });

  it.each([
    "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", // Solana SPL token program
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // Solana USDC mint
    "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN", // Stellar USDC issuer
    "Alice.near",
    USDC_IMPLICIT.toUpperCase(),
  ])("regression: rejects input containing uppercase %j (no silent lowercasing)", (addr) => {
    const v = nearAdapter.validateAddress(addr);
    expect(v.ok).toBe(false);
    expect(v.normalized).toBe(addr);
  });

  it("normalized is the trimmed input, unchanged otherwise", () => {
    expect(nearAdapter.validateAddress(`  ${REF_FINANCE} `)).toEqual({ ok: true, normalized: REF_FINANCE });
    expect(nearAdapter.validateAddress(" Alice.near ").normalized).toBe("Alice.near");
  });

  it("builds explorer urls per network", () => {
    expect(nearAdapter.explorerUrl(REF_FINANCE, "near:mainnet")).toBe(`https://nearblocks.io/address/${REF_FINANCE}`);
    expect(nearAdapter.explorerUrl("guest-book.testnet", "near:testnet")).toBe(
      "https://testnet.nearblocks.io/address/guest-book.testnet",
    );
  });

  it("returns non-empty attack vectors and audit rule pack", () => {
    expect(nearAdapter.attackVectors().length).toBeGreaterThan(0);
    expect(nearAdapter.auditRulePack()).toMatch(/predecessor_account_id/);
  });

  it("classify returns unknown for an unknown chain without fetching", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(nearAdapter.classify(REF_FINANCE, "near:nope")).resolves.toBe("unknown");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetchProgram returns ok:false when the explorer errors", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: "not found" }) });
    vi.stubGlobal("fetch", fetchMock);
    const art = await nearAdapter.fetchProgram(REF_FINANCE, "near:mainnet");
    expect(fetchMock).toHaveBeenCalledWith("/api/explorer", expect.objectContaining({ method: "POST" }));
    expect(art.ok).toBe(false);
    expect(art.unavailableReason).toBeTruthy();
  });
});
