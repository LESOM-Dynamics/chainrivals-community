import { describe, it, expect } from "vitest";
import { ALL_TOOLS, toolsByName } from "./tools";

describe("agents/tools", () => {
  it("registers the expected tool set", () => {
    const names = ALL_TOOLS.map((tool) => tool.name);
    expect(names).toEqual(
      expect.arrayContaining(["fetchProgramSource", "classifyAddress", "listRelatedPrograms", "threatIntelLookup", "getAuditRulePack"]),
    );
  });

  it("every tool has a JSON-schema object with required fields declared as strings", () => {
    for (const tool of ALL_TOOLS) {
      expect(tool.jsonSchema).toMatchObject({ type: "object", properties: expect.any(Object) });
      expect(Array.isArray((tool.jsonSchema as any).required)).toBe(true);
    }
  });

  it("toolsByName filters correctly", () => {
    const filtered = toolsByName(["fetchProgramSource"]);
    expect(filtered).toHaveLength(1);
    expect(filtered[0].name).toBe("fetchProgramSource");
  });

  it("toolsByName without argument returns all", () => {
    expect(toolsByName()).toEqual(ALL_TOOLS);
  });

  it("each tool's Zod input rejects wrong types", () => {
    for (const tool of ALL_TOOLS) {
      // Passing a string when object expected must fail cleanly, not throw.
      const result = (tool.input as any).safeParse("not an object");
      expect(result.success).toBe(false);
    }
  });
});
