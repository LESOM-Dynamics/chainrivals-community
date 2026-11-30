import { afterEach, describe, expect, it, vi } from "vitest";

const installs: any[] = [];
vi.mock("@/lib/server/connectors/resolve", () => ({
  findInstallationsForCapability: vi.fn(async () => installs),
}));

import { resolveSandbox, listAvailableSandboxes } from "./resolve";

afterEach(() => {
  installs.length = 0;
  vi.unstubAllEnvs();
});

describe("resolveSandbox failover chain", () => {
  it("uses connectors first, then env providers, as safe fallbacks", async () => {
    installs.push({ installation: { id: "i1", provider_id: "locci" }, credentials: { api_key: "k" } });
    vi.stubEnv("LOCCI_SELF_HOSTED_URL", "https://locci.example");
    vi.stubEnv("LOCCI_SELF_HOSTED_API_KEY", "k2");
    vi.stubEnv("E2B_API_KEY", "e2b_x");
    const r = await resolveSandbox({ moduleId: "investigator", orgId: "org" });
    expect(r?.providerId).toBe("locci");
    expect(r?.source).toBe("connector");
    expect(r?.fallbacks.map((f) => f.providerId)).toEqual(["e2b", "locci_self_hosted"]);
    const listed = await listAvailableSandboxes("investigator", "org");
    expect(listed.map((l) => l.providerId)).toEqual(["locci", "e2b", "locci_self_hosted"]);
  });

  it("never fails over a provider the user picked explicitly", async () => {
    installs.push({ installation: { id: "i1", provider_id: "locci" }, credentials: { api_key: "k" } });
    vi.stubEnv("E2B_API_KEY", "e2b_x");
    const r = await resolveSandbox({ moduleId: "investigator", orgId: "org", providerId: "e2b" });
    expect(r?.providerId).toBe("e2b");
    expect(r?.fallbacks).toEqual([]);
  });

  it("drops weaker fallbacks in safe mode and honours SANDBOX_FAILOVER=off", async () => {
    installs.push({ installation: { id: "i1", provider_id: "e2b" }, credentials: { api_key: "e2b_x" } });
    vi.stubEnv("LOCCI_API_KEY", "lk");
    expect((await resolveSandbox({ moduleId: "watchtower" }))?.fallbacks).toEqual([]);
    vi.stubEnv("SANDBOX_FAILOVER", "any");
    expect((await resolveSandbox({ moduleId: "watchtower" }))?.fallbacks.map((f) => f.providerId)).toEqual(["locci"]);
    vi.stubEnv("SANDBOX_FAILOVER", "off");
    vi.stubEnv("VERCEL_SANDBOX_TOKEN", "t");
    vi.stubEnv("VERCEL_SANDBOX_TEAM_ID", "team");
    vi.stubEnv("VERCEL_SANDBOX_PROJECT_ID", "prj");
    expect((await resolveSandbox({ moduleId: "watchtower" }))?.fallbacks).toEqual([]);
  });

  it("returns null when nothing is configured", async () => {
    expect(await resolveSandbox({ moduleId: "watchtower" })).toBeNull();
  });
});
