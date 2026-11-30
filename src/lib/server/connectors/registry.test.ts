import { describe, expect, it } from "vitest";
import { getConnector, listManifests } from "./registry";

describe("connector registry", () => {
  it("includes Supabase as a system connector with platform capabilities", () => {
    const adapter = getConnector("supabase");
    expect(adapter).toBeTruthy();
    expect(adapter!.manifest.scope).toBe("system");
    expect(adapter!.manifest.category).toBe("cloud");
    expect(adapter!.manifest.capabilities.map((c) => c.id)).toEqual(
      expect.arrayContaining(["platform.auth", "platform.database", "platform.admin"]),
    );
  });

  it("lists installable adapters without duplicates", () => {
    const ids = listManifests().map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(
      expect.arrayContaining([
        "supabase",
        "stripe",
        "forta",
        "exa",
        "tavily",
        "slack",
        "sentry",
        "github",
      ]),
    );
  });
});
