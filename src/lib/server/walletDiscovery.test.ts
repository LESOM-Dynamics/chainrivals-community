import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { discoverAddress, discoverOnChain } from "./walletDiscovery";

const WALLET = "0x1111111111111111111111111111111111111111";
const DEPLOYED = "0x2222222222222222222222222222222222222222";
const INTERACTED = "0x3333333333333333333333333333333333333333";
const FACTORY_CHILD = "0x4444444444444444444444444444444444444444";
const PROXY_IMPL = "0x5555555555555555555555555555555555555555";

function padAddress(addr: string): string {
  return `0x${addr.slice(2).toLowerCase().padStart(64, "0")}`;
}

function mockFetch(handlers: {
  txlist?: unknown;
  txlistinternal?: unknown;
  getsourcecode?: (address: string) => unknown;
  eth_getCode?: (address: string) => string;
  eth_call?: (to: string, data: string) => string | null;
}) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = typeof init?.body === "string" ? init.body : "";

    if (url.includes("etherscan.io")) {
      if (url.includes("action=txlistinternal")) {
        return {
          ok: true,
          json: async () => handlers.txlistinternal ?? { status: "0", message: "No transactions found" },
        } as Response;
      }
      if (url.includes("action=txlist")) {
        return {
          ok: true,
          json: async () => handlers.txlist ?? { status: "1", result: [] },
        } as Response;
      }
      if (url.includes("action=getsourcecode")) {
        const addr = new URL(url).searchParams.get("address") || "";
        return {
          ok: true,
          json: async () =>
            handlers.getsourcecode?.(addr) ?? {
              status: "1",
              result: [{ ContractName: "C", SourceCode: "", Proxy: "0", Implementation: "" }],
            },
        } as Response;
      }
    }

    if (body.includes("eth_getCode")) {
      const parsed = JSON.parse(body);
      const target = String(parsed.params?.[0] || "").toLowerCase();
      const code = handlers.eth_getCode?.(target) ?? "0x";
      return { ok: true, json: async () => ({ result: code }) } as Response;
    }

    if (body.includes("eth_call")) {
      const parsed = JSON.parse(body);
      const to = String(parsed.params?.[0]?.to || "").toLowerCase();
      const data = String(parsed.params?.[0]?.data || "");
      const result = handlers.eth_call?.(to, data) ?? null;
      return { ok: true, json: async () => ({ result }) } as Response;
    }

    return { ok: false, json: async () => ({}) } as Response;
  });
}

describe("walletDiscovery", () => {
  beforeEach(() => {
    vi.stubEnv("ETHERSCAN_API_KEY", "test-key");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("rejects unsupported address formats without fabricating contracts", async () => {
    const report = await discoverAddress({ address: "!!!not-valid!!!", refresh: true });
    expect(report.contracts).toEqual([]);
    expect(report.limitations.some((l) => /does not match/i.test(l))).toBe(true);
  });

  it("maps EVM creation txs as deployed and counterparties as interacted", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        txlist: {
          status: "1",
          result: [
            { to: "", contractAddress: DEPLOYED, timeStamp: "1700000000" },
            { to: INTERACTED, contractAddress: "", timeStamp: "1700000001" },
            { to: INTERACTED, contractAddress: "", timeStamp: "1700000002" },
          ],
        },
        eth_getCode: (addr) =>
          addr === INTERACTED.toLowerCase() || addr === DEPLOYED.toLowerCase() ? "0x60806040" : "0x",
        getsourcecode: () => ({
          status: "1",
          result: [{ ContractName: "Token", SourceCode: "pragma", Proxy: "0", Implementation: "" }],
        }),
      }),
    );

    const related = await discoverOnChain(WALLET, "1", true, {
      includeOwned: false,
      includeFactory: false,
      maxDepth: 0,
    });
    expect(related.some((r) => r.relation === "deployed" && r.address.toLowerCase() === DEPLOYED.toLowerCase())).toBe(true);
    expect(related.some((r) => r.relation === "interacted" && r.address.toLowerCase() === INTERACTED.toLowerCase())).toBe(true);
    expect(related.find((r) => r.relation === "interacted")?.confidence).toBe("medium");
  });

  it("does not label interacted contracts as deployed", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        txlist: {
          status: "1",
          result: [{ to: INTERACTED, contractAddress: "", timeStamp: "1" }],
        },
        eth_getCode: () => "0x1234",
      }),
    );

    const related = await discoverOnChain(WALLET, "1", true, {
      includeOwned: false,
      includeFactory: false,
      maxDepth: 0,
    });
    expect(related.every((r) => r.relation !== "deployed")).toBe(true);
    expect(related.some((r) => r.relation === "interacted")).toBe(true);
  });

  it("labels owns only when owner() returns the wallet", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        txlist: {
          status: "1",
          result: [{ to: INTERACTED, contractAddress: "", timeStamp: "1" }],
        },
        eth_getCode: () => "0x60806040",
        eth_call: (to, data) => {
          if (to === INTERACTED.toLowerCase() && data.startsWith("0x8da5cb5b")) {
            return padAddress(WALLET);
          }
          return null;
        },
      }),
    );

    const related = await discoverOnChain(WALLET, "1", true, {
      includeOwned: true,
      includeFactory: false,
      maxDepth: 0,
    });
    const owned = related.find((r) => r.relation === "owns");
    expect(owned?.address.toLowerCase()).toBe(INTERACTED.toLowerCase());
    expect(owned?.confidence).toBe("high");
    expect(owned?.evidence).toMatch(/owner\(\)/);
  });

  it("does not claim owns when owner() returns a different address", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        txlist: {
          status: "1",
          result: [{ to: INTERACTED, contractAddress: "", timeStamp: "1" }],
        },
        eth_getCode: () => "0x60806040",
        eth_call: () => padAddress("0x9999999999999999999999999999999999999999"),
      }),
    );

    const related = await discoverOnChain(WALLET, "1", true, {
      includeOwned: true,
      includeFactory: false,
      maxDepth: 0,
    });
    expect(related.every((r) => r.relation !== "owns")).toBe(true);
  });

  it("discovers factory_created from internal CREATE/CREATE2", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        txlist: { status: "1", result: [] },
        txlistinternal: {
          status: "1",
          result: [
            {
              type: "create2",
              from: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
              contractAddress: FACTORY_CHILD,
              timeStamp: "1700000100",
            },
          ],
        },
      }),
    );

    const related = await discoverOnChain(WALLET, "1", false, {
      includeOwned: false,
      includeFactory: true,
      maxDepth: 0,
    });
    const factory = related.find((r) => r.relation === "factory_created");
    expect(factory?.address.toLowerCase()).toBe(FACTORY_CHILD.toLowerCase());
    expect(factory?.confidence).toBe("medium");
    expect(factory?.evidence).toMatch(/CREATE2/i);
  });

  it("follows proxy implementation at recursion depth 1", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        txlist: {
          status: "1",
          result: [{ to: "", contractAddress: DEPLOYED, timeStamp: "1" }],
        },
        getsourcecode: (addr) => {
          if (addr.toLowerCase() === DEPLOYED.toLowerCase()) {
            return {
              status: "1",
              result: [
                {
                  ContractName: "Proxy",
                  SourceCode: "pragma",
                  Proxy: "1",
                  Implementation: PROXY_IMPL,
                },
              ],
            };
          }
          return {
            status: "1",
            result: [{ ContractName: "Impl", SourceCode: "pragma", Proxy: "0", Implementation: "" }],
          };
        },
      }),
    );

    const related = await discoverOnChain(WALLET, "1", false, {
      includeOwned: false,
      includeFactory: false,
      maxDepth: 1,
    });
    expect(related.some((r) => r.relation === "deployed")).toBe(true);
    expect(
      related.some(
        (r) =>
          r.relation === "proxy_implementation" &&
          r.address.toLowerCase() === PROXY_IMPL.toLowerCase(),
      ),
    ).toBe(true);
  });
});
