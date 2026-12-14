import { describe, expect, it } from "vitest";
import {
  NAV_GROUPS,
  NAV_ITEMS,
  getModuleForPath,
  getNavItemById,
  navItemIsActive,
} from "./constants";

describe("module navigation IA", () => {
  it("keeps Check Contract, Signal, History, Leaderboard, Connectors as platform scope", () => {
    for (const id of ["home", "briefs", "history", "leaderboard", "connectors"]) {
      expect(getNavItemById(id)?.scope).toBe("platform");
    }
  });

  it("exposes Signal at /briefs", () => {
    expect(getNavItemById("briefs")?.path).toBe("/briefs");
    expect(getNavItemById("briefs")?.label).toBe("Signal");
  });

  it("places WatchTower surfaces under watchtower scope", () => {
    for (const id of ["monitor", "intel", "simulation"]) {
      expect(getNavItemById(id)?.scope).toBe("watchtower");
    }
  });

  it("places Investigator surfaces under investigator scope", () => {
    for (const id of ["investigator", "investigator-entities", "investigator-interventions", "investigator-reports", "investigator-team"]) {
      expect(getNavItemById(id)?.scope).toBe("investigator");
    }
  });

  it("infers module from paths", () => {
    expect(getModuleForPath("/monitor")).toBe("watchtower");
    expect(getModuleForPath("/investigator/cases/abc")).toBe("investigator");
    expect(getModuleForPath("/")).toBeNull();
  });

  it("activates nested investigator routes", () => {
    expect(navItemIsActive("/investigator/cases/1", "/investigator")).toBe(true);
  });

  it("exposes module-scoped groups", () => {
    expect(NAV_GROUPS.some((g) => g.module === "watchtower")).toBe(true);
    expect(NAV_GROUPS.some((g) => g.module === "investigator")).toBe(true);
    expect(NAV_ITEMS.length).toBeGreaterThanOrEqual(12);
  });
});
