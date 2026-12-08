import { afterEach, describe, expect, it, vi } from "vitest";

const installs: any[] = [];
vi.mock("@/lib/server/connectors/resolve", () => ({
  findInstallationsForCapability: vi.fn(async () => installs),
}));

import { resolveSandbox, listAvailableSandboxes } from "./resolve";
import { createSandboxProvider, SANDBOX_PROVIDER_EGRESS, SANDBOX_PROVIDER_IDS } from "./registry";

afterEach(() => {
  installs.length = 0;
  vi.unstubAllEnvs();
});

describe("resolveSandbox failover chain", () => {
  it("defaults to the strongest egress control, not the first connector", async () => {
    installs.push({ installation: { id: "i1", provider_id: "locci" }, credentials: { api_key: "k" } });
    vi.stubEnv("LOCCI_SELF_HOSTED_URL", "https://locci.example");
    vi.stubEnv("LOCCI_SELF_HOSTED_API_KEY", "k2");
    vi.stubEnv("E2B_API_KEY", "e2b_x");
    const r = await resolveSandbox({ moduleId: "investigator", orgId: "org" });
    expect(r?.providerId).toBe("e2b");
    expect(r?.source).toBe("env");
    // Safe failover never drops from E2B (dynamic) to Locci (none).
    expect(r?.fallbacks).toEqual([]);
    const listed = await listAvailableSandboxes("investigator", "org");
    expect(listed.map((l) => l.providerId)).toEqual(["e2b", "locci", "locci_self_hosted"]);
  });

  it("keeps connector-before-env order between providers of equal strength", async () => {
    installs.push({ installation: { id: "i1", provider_id: "locci" }, credentials: { api_key: "k" } });
    vi.stubEnv("LOCCI_SELF_HOSTED_URL", "https://locci.example");
    vi.stubEnv("LOCCI_SELF_HOSTED_API_KEY", "k2");
    vi.stubEnv("E2B_API_KEY", "e2b_x");
    vi.stubEnv("SANDBOX_FAILOVER", "any");
    const r = await resolveSandbox({ moduleId: "investigator", orgId: "org" });
    expect(r?.fallbacks.map((f) => f.providerId)).toEqual(["locci", "locci_self_hosted"]);
  });

  it("lets SANDBOX_PROVIDER override the safety order", async () => {
    installs.push({ installation: { id: "i1", provider_id: "e2b" }, credentials: { api_key: "e2b_x" } });
    vi.stubEnv("LOCCI_API_KEY", "lk");
    vi.stubEnv("SANDBOX_PROVIDER", "locci");
    const r = await resolveSandbox({ moduleId: "watchtower" });
    expect(r?.providerId).toBe("locci");
    expect(r?.fallbacks.map((f) => f.providerId)).toEqual(["e2b"]);
    expect((await listAvailableSandboxes("watchtower")).map((l) => l.providerId)).toEqual(["locci", "e2b"]);
  });

  it("offers experimental Dock to WatchTower but never to Investigator", async () => {
    vi.stubEnv("DOCK_API_URL", "http://localhost:8088");
    vi.stubEnv("DOCK_API_KEY", "dk");
    vi.stubEnv("DOCK_WORKSPACE_ID", "11111111-1111-4111-8111-111111111111");
    expect((await resolveSandbox({ moduleId: "watchtower" }))?.providerId).toBe("dock");
    expect((await listAvailableSandboxes("watchtower")).map((l) => [l.providerId, l.name])).toEqual([["dock", "Dock (experimental)"]]);
    expect(await resolveSandbox({ moduleId: "investigator" })).toBeNull();
    expect(await listAvailableSandboxes("investigator")).toEqual([]);
    // Even a Dock connector granted to Investigator is ignored.
    installs.push({ installation: { id: "i1", provider_id: "dock" }, credentials: { url: "http://localhost:8088", api_key: "dk", workspace_id: "11111111-1111-4111-8111-111111111111" } });
    expect(await resolveSandbox({ moduleId: "investigator", orgId: "org" })).toBeNull();
  });

  it("SANDBOX_PROVIDER_EGRESS matches every adapter", () => {
    const creds = { token: "t", team_id: "team", project_id: "p", api_key: "k", url: "https://x.example", template: "", workspace_id: "11111111-1111-4111-8111-111111111111" };
    for (const id of SANDBOX_PROVIDER_IDS) {
      expect(createSandboxProvider(id, creds).egressEnforcement, id).toBe(SANDBOX_PROVIDER_EGRESS[id]);
    }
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
