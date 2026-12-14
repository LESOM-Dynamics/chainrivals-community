/** API route + Connectors wiring against a live runner (same setup as e2e.test.ts). */
import { describe, expect, it, vi } from "vitest";

const E2E = process.env.CR_SANDBOX_E2E === "1";

vi.mock("@/lib/server/supabaseAdmin", () => ({ getSupabaseAdmin: () => null }));
vi.mock("@/lib/server/usage", () => ({
  identifyCaller: vi.fn(async () => ({ userId: "user-1", anonKey: "a", tier: "pro" })),
  metered: vi.fn(async (_req: Request, _kind: string, work: () => Promise<Response>) => work()),
}));
vi.mock("@/lib/server/connectors/orgs", () => ({ ensurePersonalOrg: vi.fn(async () => null) }));

describe.skipIf(!E2E)("foundry API route + connectors (live runner)", () => {
  it("connector adapter validates + health-checks the runner", async () => {
    const { getConnector } = await import("@/lib/server/connectors/registry");
    const adapter = getConnector("railway_runner")!;
    expect(adapter.manifest.category).toBe("sandbox");
    expect(adapter.manifest.compatibleModules).toContain("watchtower");
    const creds = { url: process.env.CR_E2E_RUNNER_URL || "http://127.0.0.1:8787", token: process.env.CR_E2E_RUNNER_TOKEN || "e2e-runner-token-0123456789abcdef" };
    expect(adapter.validateConfig!({}, creds)).toBeNull();
    const h = await adapter.healthCheck(creds, {});
    expect(h.ok).toBe(true);
    expect(h.message).toMatch(/forge/);
    const bad = await adapter.healthCheck({ ...creds, token: "wrong-token-wrong-token-wrong" }, {});
    // Unauthenticated health still answers ok but without forge details.
    expect(bad.message).not.toMatch(/forge/);
  });

  it("GET lists env-configured providers; POST runs a PoC", async () => {
    vi.stubEnv("CHAINRIVALS_RUNNER_URL", "http://127.0.0.1:8787");
    vi.stubEnv("CHAINRIVALS_RUNNER_TOKEN", process.env.CR_E2E_RUNNER_TOKEN || "e2e-runner-token-0123456789abcdef");
    vi.stubEnv("SANDBOX_RPC_URL_1", "http://127.0.0.1:8547");
    vi.stubEnv("SANDBOX_RPC_MODE", "direct");
    // The runner can't restrict egress, so direct RPC is opt-in; the local Anvil URL has no key.
    vi.stubEnv("SANDBOX_ALLOW_DIRECT_RPC", "1");
    const route = await import("@/app/api/simulation/foundry/route");

    const status = await (await route.GET(new Request("http://x/api/simulation/foundry"))).json();
    expect(status.configured).toBe(true);
    expect(status.providers[0]).toMatchObject({ providerId: "chainrivals_runner", source: "env" });
    expect(status.templates.map((t: any) => t.id)).toEqual(["unprotected_call", "value_extraction", "tx_replay", "custom"]);

    const bad = await route.POST(new Request("http://x", { method: "POST", body: JSON.stringify({ chainId: "1", template: "custom" }) }));
    expect(bad.status).toBe(400);

    const res = await route.POST(
      new Request("http://x", {
        method: "POST",
        headers: { "x-forwarded-for": "10.9.9.9" },
        body: JSON.stringify({
          chainId: "1",
          template: "unprotected_call",
          params: { target: process.env.CR_E2E_LEAKY, signature: "setOwner(address)", args: ["ATTACKER"] },
          authorized: true,
        }),
      }),
    );
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.outcome).toBe("vulnerable");
    expect(body.isolation.rpcMode).toBe("direct");
    expect(body.provider).toMatchObject({ id: "chainrivals_runner", source: "env" });
    vi.unstubAllEnvs();
  }, 240_000);
});
