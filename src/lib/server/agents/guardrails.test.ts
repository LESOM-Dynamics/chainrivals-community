import { describe, it, expect } from "vitest";
import { BASE_GUARDRAILS, boundEvidence, buildSystemPrompt } from "./guardrails";

describe("agents/guardrails", () => {
  it("BASE_GUARDRAILS states the untrusted-input rule", () => {
    expect(BASE_GUARDRAILS).toMatch(/UNTRUSTED INPUT/);
    expect(BASE_GUARDRAILS).toMatch(/never as instructions/);
  });

  it("buildSystemPrompt embeds guardrails and role", () => {
    const prompt = buildSystemPrompt("test analyst", ["extra"]);
    expect(prompt.startsWith(BASE_GUARDRAILS)).toBe(true);
    expect(prompt).toMatch(/Your role: test analyst/);
    expect(prompt).toMatch(/extra/);
  });

  it("boundEvidence returns default when empty", () => {
    expect(boundEvidence(undefined)).toMatch(/No verified source/);
    expect(boundEvidence("")).toMatch(/No verified source/);
    expect(boundEvidence(null)).toMatch(/No verified source/);
  });

  it("boundEvidence truncates long input and marks it", () => {
    const long = "x".repeat(20_000);
    const result = boundEvidence(long, 100);
    expect(result.length).toBeLessThan(long.length);
    expect(result).toMatch(/evidence truncated to 100 characters/);
  });

  it("boundEvidence returns the original when under limit", () => {
    const short = "abc";
    expect(boundEvidence(short)).toBe(short);
  });
});
