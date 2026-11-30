import { describe, expect, it } from "vitest";
import { suggestChainId } from "./SmartAddressInput";

describe("suggestChainId", () => {
  it("prefers mainnet when a program exists on mainnet and devnet", () => {
    expect(suggestChainId(["solana:devnet", "solana:mainnet"])).toBe("solana:mainnet");
  });

  it("keeps the current chain when the address was detected there", () => {
    expect(suggestChainId(["solana:mainnet", "solana:devnet"], "solana:devnet")).toBeNull();
  });

  it("selects the only detected chain", () => {
    expect(suggestChainId(["near:mainnet"], "1")).toBe("near:mainnet");
  });

  it("does not guess across ecosystems or without detections", () => {
    expect(suggestChainId(["1", "solana:mainnet"])).toBeNull();
    expect(suggestChainId([])).toBeNull();
    expect(suggestChainId(undefined)).toBeNull();
  });
});
