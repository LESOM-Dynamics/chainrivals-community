import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { runHypothesisEngine } from "./hypothesisEngine";

const originalFetch = global.fetch;
const originalEnv: Record<string, string | undefined> = {};

function stubEnv(key: string, value: string | undefined) {
  originalEnv[key] = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

function restoreEnv() {
  for (const key of Object.keys(originalEnv)) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
}

function openaiJsonResponse(text: string) {
  return new Response(
    JSON.stringify({
      output: [{ type: "message", content: [{ type: "output_text", text }] }],
      usage: { input_tokens: 5, output_tokens: 5 },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

describe("runHypothesisEngine", () => {
  beforeEach(() => {
    stubEnv("OPENAI_API_KEY", "test-key");
    stubEnv("ANTHROPIC_API_KEY", undefined);
    stubEnv("GEMINI_API_KEY", undefined);
    stubEnv("OPENROUTER_API_KEY", undefined);
    stubEnv("SUPABASE_SERVICE_ROLE_KEY", undefined);
    stubEnv("AGENT_TRACE_CONSOLE", "off");
    stubEnv("OPENAI_MODEL", "test-model");
  });

  afterEach(() => {
    global.fetch = originalFetch;
    restoreEnv();
    vi.restoreAllMocks();
  });

  it("returns retained hypotheses when all three agents succeed", async () => {
    const evidencePack = {
      classification: "contract",
      sourceAvailable: true,
      sourceExcerpt: "function withdraw() external { balances[msg.sender] = 0; ... }",
      observedFacts: [
        { fact: "Verified source retrieved from Etherscan V2.", source: "tool:fetchProgramSource" },
        { fact: "Address classified as contract.", source: "tool:classifyAddress" },
      ],
      ecosystemRulePackSummary: "EVM Solidity rule pack.",
      relatedFeedAlerts: 0,
      gaps: ["No related deployments checked."],
      notes: "",
    };

    const draft = {
      hypotheses: [
        {
          id: "reentrancy-on-withdraw",
          title: "Withdraw path may not follow checks-effects-interactions",
          category: "reentrancy",
          rationale: "Source excerpt shows external call in withdraw path.",
          preconditions: ["Attacker can call withdraw"],
          safeValidations: ["Add reentrancy guard unit test", "Assert invariant on balance update ordering"],
          monitoringSignals: ["Repeated withdraw calls from the same address"],
          severityIfConfirmed: "high",
          confidence: 0.55,
          evidenceRefs: ["Verified source retrieved from Etherscan V2."],
        },
      ],
      disclaimer: "Hypotheses require human review before any change.",
    };

    const critique = {
      overallConfidence: 0.5,
      summary: "One hypothesis retained.",
      retained: draft.hypotheses,
      rejected: [],
    };

    const responses = [
      openaiJsonResponse(JSON.stringify(evidencePack)),
      openaiJsonResponse(JSON.stringify(draft)),
      openaiJsonResponse(JSON.stringify(critique)),
    ];
    let call = 0;
    global.fetch = vi.fn(async () => responses[call++]) as any;

    const result = await runHypothesisEngine({
      address: "0xabc",
      chain: "Ethereum",
      chainId: "1",
      ecosystem: "evm",
      focus: "reentrancy",
    });

    expect(result.ok).toBe(true);
    expect(result.evidencePack?.classification).toBe("contract");
    expect(result.hypotheses.retained).toHaveLength(1);
    expect(result.hypotheses.retained[0].id).toBe("reentrancy-on-withdraw");
    expect(result.hypotheses.rejected).toHaveLength(0);
    expect(result.providers.evidenceGatherer).toBe("openai");
    expect(result.providers.hypothesisGenerator).toBe("openai");
    expect(result.providers.hypothesisCritic).toBe("openai");
    expect(result.trace.perAgent).toHaveLength(3);
    expect(result.trace.perAgent.every((agent) => agent.ok)).toBe(true);
  });

  it("reports failure and stops after gatherer schema-fail without invoking generator", async () => {
    // Gatherer returns invalid classification value -> Zod fails.
    const responses = [
      openaiJsonResponse(JSON.stringify({ classification: "banana" })),
    ];
    let call = 0;
    const fetchMock = vi.fn(async () => responses[call++]) as any;
    global.fetch = fetchMock;

    const result = await runHypothesisEngine({
      address: "0xabc",
      chain: "1",
      ecosystem: "evm",
    });

    expect(result.ok).toBe(false);
    expect(result.evidencePack).toBeNull();
    expect(result.hypotheses.retained).toHaveLength(0);
    expect(result.errors[0].agent).toBe("evidenceGatherer");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.providers.hypothesisGenerator).toBeNull();
  });

  it("rejects invalid input before any provider call", async () => {
    const fetchMock = vi.fn();
    global.fetch = fetchMock as any;

    await expect(
      runHypothesisEngine({ address: "", chain: "1", ecosystem: "evm" } as any),
    ).rejects.toThrow();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps evidence and marks ok=false when critic fails", async () => {
    const evidencePack = {
      classification: "contract",
      sourceAvailable: true,
      sourceExcerpt: "function pause() external {}",
      observedFacts: [{ fact: "Address classified as contract.", source: "tool:classifyAddress" }],
      ecosystemRulePackSummary: "EVM",
      relatedFeedAlerts: 0,
      gaps: [],
      notes: "",
    };
    const draft = {
      hypotheses: [
        {
          id: "pause-open",
          title: "Pause may lack access control",
          category: "access-control",
          rationale: "pause() present without visible modifier in excerpt.",
          preconditions: [],
          safeValidations: ["Call pause from a non-owner on a fork"],
          monitoringSignals: [],
          severityIfConfirmed: "high",
          confidence: 0.4,
          evidenceRefs: ["Address classified as contract."],
        },
      ],
      disclaimer: "",
    };
    const responses = [
      openaiJsonResponse(JSON.stringify(evidencePack)),
      openaiJsonResponse(JSON.stringify(draft)),
      openaiJsonResponse(JSON.stringify({ not: "a valid critic payload" })),
    ];
    let call = 0;
    global.fetch = vi.fn(async () => responses[call++]) as any;

    const result = await runHypothesisEngine({
      address: "0xabc",
      chain: "Ethereum",
      chainId: "1",
      ecosystem: "evm",
      focus: "access-control",
    });

    expect(result.ok).toBe(false);
    expect(result.evidencePack?.classification).toBe("contract");
    expect(result.hypotheses.retained).toHaveLength(0);
    expect(result.errors.some((e) => e.agent === "hypothesisCritic")).toBe(true);
  });
});
