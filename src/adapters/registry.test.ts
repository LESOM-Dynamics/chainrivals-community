import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  ADAPTERS,
  ALL_CHAINS,
  CHAINS_BY_ID,
  ECOSYSTEMS,
  getAdapter,
  getAdapterForChain,
  detectAddressAcrossAdapters,
} from "./registry";
import type { EcosystemId } from "./types";

const EVM_USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const SOL_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const STELLAR_USDC_ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const STELLAR_XLM_SAC = "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA";
const SUI_USDC_PACKAGE = "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7";
const NEUTRON_CONTRACT = "neutron1hptk0k5kng7hjy35vmh009qd5m6l33609nypgf2yc6nqnewduqasxplt4e";
const NEAR_REF = "v2.ref-finance.near";

const ALL_ECOSYSTEMS: EcosystemId[] = ["evm", "stellar", "solana", "aptos", "sui", "cosmwasm", "near"];

describe("adapters/registry", () => {
  it("registers one adapter per ecosystem", () => {
    expect(ADAPTERS.map((a) => a.ecosystem.id).sort()).toEqual([...ALL_ECOSYSTEMS].sort());
    expect(ECOSYSTEMS).toHaveLength(ADAPTERS.length);
  });

  it("chain ids are unique across every ecosystem", () => {
    const ids = ALL_CHAINS.map((c) => c.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(CHAINS_BY_ID)).toHaveLength(ids.length);
  });

  it.each(ALL_ECOSYSTEMS)("getAdapter(%s) returns the matching adapter", (eco) => {
    expect(getAdapter(eco).ecosystem.id).toBe(eco);
  });

  it.each([
    ["1", "evm"],
    ["8453", "evm"],
    ["solana:mainnet", "solana"],
    ["stellar:testnet", "stellar"],
    ["aptos:mainnet", "aptos"],
    ["sui:testnet", "sui"],
    ["cosmos:osmosis-1", "cosmwasm"],
    ["near:mainnet", "near"],
  ])("getAdapterForChain(%s) routes to %s", (chainId, eco) => {
    expect(getAdapterForChain(chainId)?.ecosystem.id).toBe(eco);
  });

  it("every registered chain routes back to its own ecosystem", () => {
    for (const chain of ALL_CHAINS) {
      expect(getAdapterForChain(chain.id)?.ecosystem.id).toBe(chain.ecosystem);
    }
  });

  it("getAdapterForChain returns null for unknown chain ids", () => {
    expect(getAdapterForChain("does-not-exist")).toBeNull();
    expect(getAdapterForChain("")).toBeNull();
  });

  describe("detectAddressAcrossAdapters", () => {
    let fetchMock: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      // Every network probe fails -> classify() falls back to "unknown" (Stellar is pure).
      fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
      vi.stubGlobal("fetch", fetchMock);
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("returns invalid for empty / whitespace input without probing", async () => {
      const r = await detectAddressAcrossAdapters("   ");
      expect(r).toEqual({ isValid: false, normalized: "", hits: [], matchedEcosystems: [] });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("returns invalid with a hint when nothing matches", async () => {
      const r = await detectAddressAcrossAdapters("not an address!");
      expect(r.isValid).toBe(false);
      expect(r.hits).toEqual([]);
      expect(r.matchedEcosystems).toEqual([]);
      expect(r.hint).toBeTruthy();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("detects an EVM address (also format-compatible with Aptos/Sui)", async () => {
      const r = await detectAddressAcrossAdapters(EVM_USDC);
      expect(r.isValid).toBe(true);
      expect(r.normalized).toBe(EVM_USDC);
      expect(r.matchedEcosystems[0]).toBe("evm");
      expect(r.matchedEcosystems).toEqual(expect.arrayContaining(["evm", "aptos", "sui"]));
      expect(r.matchedEcosystems).not.toContain("solana");
      expect(r.matchedEcosystems).not.toContain("stellar");
      // With all probes failing, every hit is "unknown" and every evm chain is listed
      const evmHits = r.hits.filter((h) => h.ecosystem === "evm");
      expect(evmHits).toHaveLength(getAdapter("evm").chains.length);
      expect(r.hits.every((h) => h.type === "unknown")).toBe(true);
    });

    it("detects a Solana base58 key", async () => {
      const r = await detectAddressAcrossAdapters(SOL_USDC_MINT);
      expect(r.isValid).toBe(true);
      expect(r.matchedEcosystems).toContain("solana");
      expect(r.matchedEcosystems).not.toContain("evm");
      expect(r.matchedEcosystems).not.toContain("aptos");
      expect(r.matchedEcosystems).not.toContain("sui");
      expect(r.hits.some((h) => h.ecosystem === "solana" && h.chainId === "solana:mainnet")).toBe(true);
    });

    it("detects a Stellar G account and keeps only the confirmed wallet hits", async () => {
      const r = await detectAddressAcrossAdapters(STELLAR_USDC_ISSUER);
      expect(r.isValid).toBe(true);
      expect(r.matchedEcosystems[0]).toBe("stellar");
      expect(r.normalized).toBe(STELLAR_USDC_ISSUER);
      // Stellar classify is pure, so its hits are confirmed and unknowns are dropped
      expect(r.hits.length).toBe(getAdapter("stellar").chains.length);
      expect(r.hits.every((h) => h.ecosystem === "stellar" && h.type === "wallet")).toBe(true);
    });

    it("detects a Stellar C contract as contract on every Stellar network", async () => {
      const r = await detectAddressAcrossAdapters(STELLAR_XLM_SAC);
      expect(r.isValid).toBe(true);
      expect(r.hits.map((h) => h.chainId).sort()).toEqual(
        getAdapter("stellar").chains.map((c) => c.id).sort(),
      );
      expect(r.hits.every((h) => h.type === "contract")).toBe(true);
    });

    it("detects a 64-hex Move address as Aptos and Sui but not EVM", async () => {
      const r = await detectAddressAcrossAdapters(SUI_USDC_PACKAGE);
      expect(r.isValid).toBe(true);
      expect(r.matchedEcosystems).toEqual(expect.arrayContaining(["aptos", "sui"]));
      expect(r.matchedEcosystems).not.toContain("evm");
      expect(r.normalized).toBe(SUI_USDC_PACKAGE);
    });

    it("detects a CosmWasm bech32 contract", async () => {
      const r = await detectAddressAcrossAdapters(NEUTRON_CONTRACT);
      expect(r.isValid).toBe(true);
      expect(r.matchedEcosystems).toContain("cosmwasm");
      expect(r.matchedEcosystems).not.toContain("evm");
      expect(r.matchedEcosystems).not.toContain("solana");
    });

    it("detects a NEAR named account", async () => {
      const r = await detectAddressAcrossAdapters(NEAR_REF);
      expect(r.isValid).toBe(true);
      expect(r.matchedEcosystems).toEqual(["near"]);
      expect(r.hits.map((h) => h.chainId).sort()).toEqual(["near:mainnet", "near:testnet"]);
    });

    it.each([
      ["Solana USDC mint", SOL_USDC_MINT, ["solana"]],
      ["Stellar G account", STELLAR_USDC_ISSUER, ["stellar"]],
      ["Stellar C contract", STELLAR_XLM_SAC, ["stellar"]],
    ])("regression: %s is not misdetected as NEAR", async (_label, addr, expected) => {
      const r = await detectAddressAcrossAdapters(addr as string);
      expect(r.matchedEcosystems).not.toContain("near");
      expect(r.matchedEcosystems).toEqual(expected);
      expect(r.hits.some((h) => h.ecosystem === "near")).toBe(false);
    });

    it("trims input before matching", async () => {
      const r = await detectAddressAcrossAdapters(`  ${EVM_USDC}  `);
      expect(r.normalized).toBe(EVM_USDC);
    });
  });
});
