// @vitest-environment node
import { describe, expect, it } from "vitest";
import { matchAlerts, validateMonitorInput } from "./monitors";
import { CHAINS } from "@/lib/constants";

describe("monitored contracts", () => {
  it("validates chain and address", () => {
    const chain = CHAINS[0].id;
    expect(validateMonitorInput({ chain, address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", label: "  USDC " })).toEqual({
      chain,
      address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
      label: "USDC",
    });
    expect(validateMonitorInput({ chain: "nope", address: "0xabc" })).toHaveProperty("error");
    expect(validateMonitorInput({ chain, address: "x" })).toHaveProperty("error");
    expect(validateMonitorInput({ chain, address: "0xabc<script>" })).toHaveProperty("error");
  });

  it("matches alerts to monitors by address, case-insensitively", () => {
    const monitors = [
      { id: "m1", address: "0xABCDEF0000000000000000000000000000000001" },
      { id: "m2", address: "0xabcdef0000000000000000000000000000000001" },
      { id: "m3", address: "0x9999" },
    ];
    const alert = (addr: string) => ({ id: addr, sev: "high", type: "exploit", proto: "", chain: "Ethereum", src: "feed", addr, msg: "drain", ts: "", tx: "", read: false as const, usdAtRisk: null });
    const out = matchAlerts(monitors, [alert("0xabcdef0000000000000000000000000000000001"), alert("0x1234"), alert("")]);
    expect(out.map((m) => m.monitorId).sort()).toEqual(["m1", "m2"]);
  });
});
