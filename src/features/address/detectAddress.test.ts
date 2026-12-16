import { describe, expect, it, vi } from "vitest";

const detect = vi.fn();
vi.mock("@/adapters/registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/adapters/registry")>()),
  detectAddressAcrossAdapters: (...a: unknown[]) => detect(...a),
}));
const { detectAddress } = await import("./detectAddress");

describe("address feedback", () => {
  it("a 20-byte 0x address is reported as EVM, not as ambiguous", async () => {
    detect.mockResolvedValueOnce({
      isValid: true,
      normalized: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
      matchedEcosystems: ["aptos", "evm", "sui"],
      hits: [{ chainId: "1", chainName: "Ethereum", type: "contract" }],
    });
    const r = await detectAddress("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
    expect(r.feedback).toBe("Detected contract on Ethereum (EVM).");
  });

  it("a genuinely ambiguous address asks the user to pick a network", async () => {
    detect.mockResolvedValueOnce({ isValid: true, normalized: "0x1", matchedEcosystems: ["aptos", "sui"], hits: [] });
    const r = await detectAddress("0x1");
    expect(r.feedback).toMatch(/^This address format is used on .*Aptos.*Sui.*Pick the network above/);
  });
});
