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

describe("direct RPC and the Runner's per-sandbox egress", () => {
  it("allows direct RPC on a Runner that enforces egress (iptables), refuses it when unenforced", async () => {
    directRpc();
    const enforced = starter("chainrivals_runner", "none", "dynamic", true);
    const ok = await runFoundryHarness(input(), { provider: enforced.provider, source: "env" });
    expect(ok.provider.sandboxId).toBe("chainrivals_runner-box");

    const open = starter("chainrivals_runner", "none", "none", true);
    const refused = await runFoundryHarness(input(), { provider: open.provider, source: "env" });
    expect(open.destroyed()).toBe(1);
    expect(refused.error).toMatch(/only runs with the read-only RPC relay/);
  });
});

describe("warm pooling", () => {
  it("pools Watchtower runs per org but never Investigator runs", async () => {
    vi.stubEnv("SANDBOX_ALLOW_DIRECT_RPC", "1");
    vi.stubEnv("SANDBOX_RPC_URL_1", "https://eth.example");
    const w = recorder("locci", "none");
    await runFoundryHarness(input(), { provider: w.provider, source: "env" }, { orgId: "org-1" });
    expect(w.specs[0].poolKey).toBe("org-1");
    // Investigator is confidential, so Locci only qualifies self-hosted and operator-attested.
    vi.stubEnv("SANDBOX_EGRESS_ATTESTED", "locci_self_hosted");
    const i = recorder("locci_self_hosted", "none");
    await runFoundryHarness(input({ moduleId: "investigator" }), { provider: i.provider, source: "env" }, { orgId: "org-1" });
    expect(i.specs[0].poolKey).toBeUndefined();
  });
});

/** Provider whose sandbox starts, reports `sessionEgress`, then stops the run at writeFiles. */
function starter(id: SandboxProvider["id"], providerEgress: SandboxProvider["egressEnforcement"], sessionEgress = providerEgress, decidedAtCreate = false) {
  const created: SandboxSpec[] = [];
  let destroyed = 0;
  const provider: SandboxProvider = {
    id,
    name: id,
    egressEnforcement: providerEgress,
    ...(decidedAtCreate ? { egressDecidedAtCreate: true } : {}),
    async create(spec) {
      created.push(spec);
      return {
        id: `${id}-box`,
        providerId: id,
        workdir: "/w",
        egressEnforcement: sessionEgress,
        async writeFiles() {
          throw new Error("stop here");
        },
        async exec() {
          return { exitCode: 0, stdout: "", stderr: "", durationMs: 0 };
        },
        async destroy() {
          destroyed++;
        },
      };
    },
  };
  return { provider, created, destroyed: () => destroyed };
}

const CUSTOM_SOURCE = 'import "forge-std/Test.sol";\ncontract P is Test { function test_x() public {} }\n';
const custom = (over: Partial<FoundryRunInput> = {}) => input({ template: "custom", params: {}, source: CUSTOM_SOURCE, ...over });

function relay() {
  vi.stubEnv("APP_URL", "https://chainrivals.example");
  vi.stubEnv("SANDBOX_RELAY_SECRET", "test-relay-secret-0123456789abcdef");
  vi.stubEnv("SANDBOX_RPC_URL_1", "https://eth.example/v2/KEY");
}

describe("confidential runs only use sandboxes that block outbound traffic", () => {
  it("skips Locci for custom source, with a clear reason and hint", async () => {
    relay();
    const l = recorder("locci", "none", true);
    const res = await runFoundryHarness(custom(), { provider: l.provider, source: "env" });
    expect(l.specs).toHaveLength(0);
    expect(res.outcome).toBe("error");
    expect(res.isolation.dataClass).toBe("confidential");
    expect(res.error).toMatch(/confidential \(custom harness source is not public\)/);
    expect(res.error).toMatch(/E2B, Vercel Sandbox, Daytona/);
  });

  it("still runs public templates on Locci through the relay", async () => {
    relay();
    const l = recorder("locci", "none", true);
    const res = await runFoundryHarness(input(), { provider: l.provider, source: "env" });
    expect(l.specs).toHaveLength(1);
    expect(res.isolation.dataClass).toBe("public");
  });

  it("treats Investigator runs and user-marked runs as confidential; 'public' can't lower custom", async () => {
    relay();
    for (const run of [input({ moduleId: "investigator" }), input({ dataClass: "confidential" }), custom({ dataClass: "public" })]) {
      const l = recorder("locci", "none", true);
      const res = await runFoundryHarness(run, { provider: l.provider, source: "env" });
      expect(l.specs).toHaveLength(0);
      expect(res.isolation.dataClass).toBe("confidential");
    }
  });

  it("fails over from Locci to an enforcing provider", async () => {
    relay();
    const l = recorder("locci", "none", true);
    const d = starter("daytona", "static");
    const res = await runFoundryHarness(custom(), { provider: l.provider, source: "connector", fallbacks: [{ provider: d.provider, source: "env" }] });
    expect(l.specs).toHaveLength(0);
    expect(d.created).toHaveLength(1);
    expect(res.provider.id).toBe("daytona");
    expect(res.notes.join(" ")).toMatch(/Failover: locci: skipped — this run is confidential/);
  });

  it("checks the Runner's real egress after create: iptables passes, unenforced is destroyed and skipped", async () => {
    relay();
    const open = starter("chainrivals_runner", "none", "none", true);
    const res1 = await runFoundryHarness(custom(), { provider: open.provider, source: "env" });
    expect(open.created).toHaveLength(1);
    expect(open.destroyed()).toBe(1);
    expect(res1.error).toMatch(/sandbox reported unenforced egress/);

    const iptables = starter("chainrivals_runner", "none", "dynamic", true);
    const res2 = await runFoundryHarness(custom(), { provider: iptables.provider, source: "env" });
    expect(res2.provider.sandboxId).toBe("chainrivals_runner-box");
    expect(res2.isolation.egressEnforcement).toBe("dynamic");
  });

  it("honours SANDBOX_EGRESS_ATTESTED for self-hosted providers only", async () => {
    relay();
    vi.stubEnv("SANDBOX_EGRESS_ATTESTED", "locci_self_hosted, locci");
    const self = starter("locci_self_hosted", "none");
    const res = await runFoundryHarness(custom(), { provider: self.provider, source: "env" });
    expect(self.created).toHaveLength(1);
    expect(res.isolation.egressAttested).toBe(true);

    // Locci Cloud is third-party infrastructure: listing it does nothing.
    const cloud = recorder("locci", "none", true);
    await runFoundryHarness(custom(), { provider: cloud.provider, source: "env" });
    expect(cloud.specs).toHaveLength(0);
  });
});
