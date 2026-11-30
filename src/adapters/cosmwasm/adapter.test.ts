import { describe, it, expect, vi, afterEach } from "vitest";
import { cosmwasmAdapter } from "./adapter";

// Cosmos SDK docs example account (20-byte, valid bech32 checksum)
const COSMOS_ACCOUNT = "cosmos1fl48vsnmsdzcv85q5d2q4z5ajdha8yu34mf0eh";
// Astroport factory contract on Neutron (32-byte, valid bech32 checksum)
const NEUTRON_CONTRACT = "neutron1hptk0k5kng7hjy35vmh009qd5m6l33609nypgf2yc6nqnewduqasxplt4e";

describe("adapters/cosmwasm", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("exposes ecosystem metadata", () => {
    expect(cosmwasmAdapter.ecosystem.id).toBe("cosmwasm");
  });

  it("has a non-empty chain list with unique ids", () => {
    const ids = cosmwasmAdapter.chains.map((c) => c.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("cosmos:neutron-1");
  });

  it.each([COSMOS_ACCOUNT, NEUTRON_CONTRACT])("accepts valid bech32 address %s", (addr) => {
    expect(cosmwasmAdapter.validateAddress(addr)).toEqual({ ok: true, normalized: addr });
  });

  it.each([
    "",
    "cosmos1",
    COSMOS_ACCOUNT.toUpperCase(), // uppercase not accepted
    COSMOS_ACCOUNT.slice(0, -1), // 37-char body
    `${NEUTRON_CONTRACT}q`, // 59-char body
    COSMOS_ACCOUNT.replace("fl48", "fb48"), // 'b' not in bech32 charset
    COSMOS_ACCOUNT.replace("fl48", "fi48"), // 'i' not in bech32 charset
    COSMOS_ACCOUNT.replace("fl48", "fo48"), // 'o' not in bech32 charset
    `c1${COSMOS_ACCOUNT.slice(7)}`, // 1-char prefix
    "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
  ])("rejects invalid address %j with a hint", (addr) => {
    const v = cosmwasmAdapter.validateAddress(addr);
    expect(v.ok).toBe(false);
    expect(v.hint).toMatch(/bech32/);
  });

  it("builds explorer urls per chain with a fallback", () => {
    expect(cosmwasmAdapter.explorerUrl(NEUTRON_CONTRACT, "cosmos:neutron-1")).toBe(
      `https://www.mintscan.io/neutron/wasm/contract/${NEUTRON_CONTRACT}`,
    );
    expect(cosmwasmAdapter.explorerUrl(NEUTRON_CONTRACT, "cosmos:pion-1")).toBe(
      `https://neutron.celat.one/pion-1/contracts/${NEUTRON_CONTRACT}`,
    );
    expect(cosmwasmAdapter.explorerUrl(COSMOS_ACCOUNT, "cosmos:unknown")).toBe(
      `https://www.mintscan.io/cosmos/account/${COSMOS_ACCOUNT}`,
    );
  });

  it("returns non-empty attack vectors and audit rule pack", () => {
    expect(cosmwasmAdapter.attackVectors().length).toBeGreaterThan(0);
    expect(cosmwasmAdapter.auditRulePack()).toMatch(/CosmWasm audit checklist/);
  });

  it("classify returns unknown for an unknown chain without fetching", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(cosmwasmAdapter.classify(NEUTRON_CONTRACT, "cosmos:nope")).resolves.toBe("unknown");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("listRelatedPrograms posts getCreatorContracts and returns contracts", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, contracts: [NEUTRON_CONTRACT] }),
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(cosmwasmAdapter.listRelatedPrograms(COSMOS_ACCOUNT, "cosmos:neutron-1")).resolves.toEqual([
      expect.objectContaining({
        address: NEUTRON_CONTRACT,
        chainId: "cosmos:neutron-1",
        relation: "deployed",
        scanEligible: true,
      }),
    ]);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      ecosystem: "cosmwasm",
      chain: "cosmos:neutron-1",
      op: "getCreatorContracts",
      address: COSMOS_ACCOUNT,
    });
  });
});
