import { afterEach, describe, expect, it, vi } from "vitest";
import { attestedProviders, classifyRun, mayRun } from "./dataClass";

afterEach(() => vi.unstubAllEnvs());

describe("classifyRun", () => {
  it("defaults built-in templates to public", () => {
    expect(classifyRun({ template: "tx_replay", moduleId: "watchtower" })).toEqual({
      dataClass: "public",
      reason: "built-in template against public on-chain data",
    });
  });

  it("makes custom source, Investigator and user-marked runs confidential", () => {
    expect(classifyRun({ template: "custom", moduleId: "watchtower", dataClass: "public" }).dataClass).toBe("confidential");
    expect(classifyRun({ template: "tx_replay", moduleId: "investigator" }).dataClass).toBe("confidential");
    expect(classifyRun({ template: "unprotected_call", moduleId: "watchtower", dataClass: "confidential" }).dataClass).toBe("confidential");
  });

  it("lets operators make everything confidential", () => {
    vi.stubEnv("SANDBOX_DATA_CLASS_DEFAULT", "confidential");
    expect(classifyRun({ template: "tx_replay", moduleId: "watchtower" }).dataClass).toBe("confidential");
  });
});

describe("mayRun", () => {
  it("allows public data anywhere and confidential data only with egress control or attestation", () => {
    expect(mayRun("public", "locci", "none").ok).toBe(true);
    expect(mayRun("confidential", "e2b", "dynamic").ok).toBe(true);
    expect(mayRun("confidential", "daytona", "static").ok).toBe(true);
    expect(mayRun("confidential", "docker_sandboxes", "static").ok).toBe(true);
    expect(mayRun("confidential", "locci", "none").ok).toBe(false);
    vi.stubEnv("SANDBOX_EGRESS_ATTESTED", "dock,railway_runner,locci");
    expect([...attestedProviders()]).toEqual(["dock"]);
    expect(mayRun("confidential", "dock", "none")).toEqual({ ok: true, attested: true });
    expect(mayRun("confidential", "railway_runner", "none").ok).toBe(false);
  });
});
