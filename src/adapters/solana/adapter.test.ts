import { describe, it, expect, vi, afterEach } from "vitest";
import { solanaAdapter } from "./adapter";

const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const SPL_TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

describe("adapters/solana", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("exposes ecosystem metadata", () => {
    expect(solanaAdapter.ecosystem.id).toBe("solana");
  });

  it("has a non-empty chain list with unique ids", () => {
    const ids = solanaAdapter.chains.map((c) => c.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(["solana:mainnet", "solana:devnet"]));
    expect(solanaAdapter.chains.every((c) => c.ecosystem === "solana")).toBe(true);
  });

  it.each([SYSTEM_PROGRAM, SPL_TOKEN, USDC_MINT])("accepts valid base58 key %s", (addr) => {
    expect(solanaAdapter.validateAddress(addr)).toEqual({ ok: true, normalized: addr });
  });

  it("trims whitespace", () => {
    expect(solanaAdapter.validateAddress(` ${SPL_TOKEN} `)).toEqual({ ok: true, normalized: SPL_TOKEN });
  });

  it.each([
    "",
    "1111111111111111111111111111111", // 31 chars
    `${USDC_MINT}A`, // 45 chars
    "0PjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // contains 0
    "OPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // contains O
    "IPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // contains I
    "lPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // contains l
    "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", // EVM address
    "EPjFWdd5AufqSSqeM2qN1xzy-apC8G4wEGGkZwyTDt1v", // punctuation
  ])("rejects invalid key %j with a hint", (addr) => {
    const v = solanaAdapter.validateAddress(addr);
    expect(v.ok).toBe(false);
    expect(v.hint).toMatch(/base58/);
  });

  it("builds explorer urls with a devnet cluster param", () => {
    expect(solanaAdapter.explorerUrl(SPL_TOKEN, "solana:mainnet")).toBe(
      `https://explorer.solana.com/address/${SPL_TOKEN}`,
    );
    expect(solanaAdapter.explorerUrl(SPL_TOKEN, "solana:devnet")).toBe(
      `https://explorer.solana.com/address/${SPL_TOKEN}?cluster=devnet`,
    );
  });

  it("returns Solana-builder attack vectors and Anchor/Rust audit rule pack", () => {
    const vectors = solanaAdapter.attackVectors();
    expect(vectors.length).toBeGreaterThanOrEqual(7);
    expect(new Set(vectors.map((v) => v.id)).size).toBe(vectors.length);
    expect(vectors.map((v) => v.id)).toEqual(
      expect.arrayContaining([
        "missing_signer",
        "account_confusion",
        "pda_collision",
        "cpi_privilege",
        "arbitrary_cpi",
        "reinit_close",
        "token_authority",
      ]),
    );
    const pack = solanaAdapter.auditRulePack();
    expect(pack.length).toBeGreaterThan(0);
    expect(pack).toMatch(/Signer checks/);
    expect(pack).toMatch(/Arbitrary CPI/);
    expect(pack).toMatch(/Sysvar spoofing/);
  });

  it("classify returns unknown for an unknown chain without fetching", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(solanaAdapter.classify(SPL_TOKEN, "solana:nope")).resolves.toBe("unknown");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("listRelatedPrograms posts to /api/explorer and returns programs", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, programs: [SPL_TOKEN] }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(solanaAdapter.listRelatedPrograms(USDC_MINT, "solana:mainnet")).resolves.toEqual([
      expect.objectContaining({
        address: SPL_TOKEN,
        chainId: "solana:mainnet",
        relation: "deployed",
        scanEligible: true,
      }),
    ]);
    expect(fetchMock).toHaveBeenCalledWith("/api/explorer", expect.objectContaining({ method: "POST" }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      ecosystem: "solana",
      chain: "solana:mainnet",
      op: "getWalletPrograms",
      address: USDC_MINT,
    });
  });

  it("listRelatedPrograms returns [] on explorer error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: "boom" }) }));
    await expect(solanaAdapter.listRelatedPrograms(USDC_MINT, "solana:mainnet")).resolves.toEqual([]);
  });
});
