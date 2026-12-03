import { afterEach, describe, expect, it, vi } from "vitest";
import type { SandboxProvider, SandboxSpec } from "../types";
import { runFoundryHarness, type FoundryRunInput } from "./run";

vi.mock("@/lib/server/supabaseAdmin", () => ({ getSupabaseAdmin: () => null }));

afterEach(() => vi.unstubAllEnvs());

/** Provider that records what it was asked to create, then fails so the run stops before any exec. */
function recorder(id: SandboxProvider["id"], egressEnforcement: SandboxProvider["egressEnforcement"], requiresRelay = false) {
  const specs: SandboxSpec[] = [];
  const provider: SandboxProvider = {
    id,
    name: id,
    egressEnforcement,
    requiresRelay,
    async create(spec) {
      specs.push(spec);
      throw new Error("stop here");
    },
  };
  return { provider, specs };
}

const input = (over: Partial<FoundryRunInput> = {}): FoundryRunInput =>
  ({ chainId: "1", template: "tx_replay", params: { txHash: `0x${"ab".repeat(32)}` }, moduleId: "watchtower", authorized: true, ...over }) as FoundryRunInput;

function directRpc() {
  // Localhost app URL and no relay base: resolveRpcAccess falls back to direct mode.
  vi.stubEnv("APP_URL", "http://localhost:3000");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
  vi.stubEnv("SANDBOX_RELAY_BASE_URL", "");
  vi.stubEnv("SANDBOX_RPC_URL_1", "https://eth.example/v2/SECRET_KEY");
}

describe("direct RPC is refused for open-egress providers", () => {
  it("skips self-hosted Locci / runners (egress none) when the relay is unavailable", async () => {
    directRpc();
    for (const id of ["locci_self_hosted", "chainrivals_runner", "railway_runner"] as const) {
      const r = recorder(id, "none");
      const res = await runFoundryHarness(input(), { provider: r.provider, source: "env" });
      expect(r.specs, id).toHaveLength(0);
      expect(res.outcome).toBe("error");
      expect(res.error).toMatch(/only runs with the read-only RPC relay/);
    }
  });

  it("still allows providers that enforce egress to use direct RPC", async () => {
    directRpc();
    const r = recorder("daytona", "static");
    await runFoundryHarness(input(), { provider: r.provider, source: "env" });
    expect(r.specs).toHaveLength(1);
  });

  it("SANDBOX_ALLOW_DIRECT_RPC=1 opts back in", async () => {
    directRpc();
    vi.stubEnv("SANDBOX_ALLOW_DIRECT_RPC", "1");
    const r = recorder("locci_self_hosted", "none");
    await runFoundryHarness(input(), { provider: r.provider, source: "env" });
    expect(r.specs).toHaveLength(1);
  });
});

describe("warm pooling", () => {
  it("pools Watchtower runs per org but never Investigator runs", async () => {
    vi.stubEnv("SANDBOX_ALLOW_DIRECT_RPC", "1");
    vi.stubEnv("SANDBOX_RPC_URL_1", "https://eth.example");
    const w = recorder("locci", "none");
    await runFoundryHarness(input(), { provider: w.provider, source: "env" }, { orgId: "org-1" });
    expect(w.specs[0].poolKey).toBe("org-1");
    const i = recorder("locci", "none");
    await runFoundryHarness(input({ moduleId: "investigator" }), { provider: i.provider, source: "env" }, { orgId: "org-1" });
    expect(i.specs[0].poolKey).toBeUndefined();
  });
});
