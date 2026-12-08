import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

const DOCK_ENV = {
  DOCK_API_URL: "http://localhost:8088",
  DOCK_API_KEY: "dk",
  DOCK_WORKSPACE_ID: "11111111-1111-4111-8111-111111111111",
};

async function load(edition: "cloud" | "community") {
  vi.stubEnv("NEXT_PUBLIC_CHAINRIVALS_EDITION", edition);
  for (const [k, v] of Object.entries(DOCK_ENV)) vi.stubEnv(k, v);
  vi.resetModules();
  const registry = await import("./registry");
  const connectors = await import("@/lib/server/connectors/providers/sandboxes");
  return { registry, connectors };
}

describe("experimental Dock is Community-only", () => {
  it("is listed with an experimental badge in Community", async () => {
    const { registry, connectors } = await load("community");
    const dock = connectors.sandboxAdapters.find((a) => a.manifest.id === "dock");
    expect(dock?.manifest.stability).toBe("experimental");
    expect(dock?.manifest.stabilityNote).toMatch(/experimental/i);
    expect(dock?.manifest.compatibleModules).not.toContain("investigator");
    expect(registry.sandboxCandidatesFromEnv().map((c) => c.id)).toContain("dock");
    expect(registry.validateSandboxCredentials("dock", { url: "http://localhost:8088", api_key: "k", workspace_id: "nope" })).toMatch(/UUID/);
    expect(registry.validateSandboxCredentials("dock", { url: "http://localhost:8088", api_key: "k", workspace_id: DOCK_ENV.DOCK_WORKSPACE_ID })).toBeNull();
  });

  it("is absent from Cloud: no catalog entry, no env provider, connecting is refused", async () => {
    const { registry, connectors } = await load("cloud");
    expect(connectors.sandboxAdapters.map((a) => a.manifest.id)).not.toContain("dock");
    expect(registry.sandboxCandidatesFromEnv().map((c) => c.id)).not.toContain("dock");
    expect(registry.validateSandboxCredentials("dock", { url: "https://d.example", api_key: "k", workspace_id: DOCK_ENV.DOCK_WORKSPACE_ID })).toMatch(/Community/);
  });

  it("no other provider carries a stability badge", async () => {
    const { connectors } = await load("community");
    expect(connectors.sandboxAdapters.filter((a) => a.manifest.stability).map((a) => a.manifest.id)).toEqual(["dock"]);
  });
});
