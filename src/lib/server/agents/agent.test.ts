import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { z } from "zod";
import { defineAgent, runAgent } from "./agent";
import type { ToolDefinition } from "./types";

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

describe("runAgent", () => {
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

  it("runs a tool loop and returns validated output", async () => {
    const echoTool: ToolDefinition = {
      name: "echo",
      description: "Echo back the text field.",
      input: z.object({ text: z.string() }),
      jsonSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
      handler: async ({ text }) => ({ echoed: text }),
    };

    const agent = defineAgent({
      name: "testAgent",
      system: "test system",
      tools: [echoTool],
      input: z.object({ q: z.string() }),
      output: z.object({ answer: z.string() }),
      buildPrompt: (input) => `Q: ${input.q}`,
      maxTokens: 512,
    });

    const responses = [
      // First provider call: model asks to invoke `echo`.
      {
        output: [
          { type: "function_call", call_id: "call_1", name: "echo", arguments: JSON.stringify({ text: "hi" }) },
        ],
        usage: { input_tokens: 10, output_tokens: 5 },
      },
      // Second call: model returns final JSON.
      {
        output: [
          { type: "message", content: [{ type: "output_text", text: '{"answer":"done"}' }] },
        ],
        usage: { input_tokens: 12, output_tokens: 6 },
      },
    ];

    let call = 0;
    global.fetch = vi.fn(async (_url: any, _init: any) => {
      const body = JSON.stringify(responses[call++]);
      return new Response(body, { status: 200, headers: { "Content-Type": "application/json" } });
    }) as any;

    const run = await runAgent(agent, { q: "hello" }, { persist: false });

    expect(run.ok).toBe(true);
    expect(run.output).toEqual({ answer: "done" });
    expect(run.provider).toBe("openai");
    expect(run.model).toBe("test-model");
    expect(run.usage.inputTokens).toBe(22);
    expect(run.usage.outputTokens).toBe(11);

    // Events: run_start, provider_attempt, assistant_message, tool_call, tool_result,
    // provider_attempt, assistant_message, run_end.
    const kinds = run.events.map((event) => event.kind);
    expect(kinds).toContain("tool_call");
    expect(kinds).toContain("tool_result");
    expect(kinds.filter((k) => k === "assistant_message").length).toBe(2);
    expect(kinds[kinds.length - 1]).toBe("run_end");
  });

  it("fails cleanly when output does not match schema", async () => {
    const agent = defineAgent({
      name: "badOutput",
      system: "test",
      input: z.object({}),
      output: z.object({ required: z.string() }),
      buildPrompt: () => "prompt",
    });

    global.fetch = vi.fn(async () => new Response(JSON.stringify({
      output: [{ type: "message", content: [{ type: "output_text", text: '{"other":"value"}' }] }],
      usage: { input_tokens: 1, output_tokens: 1 },
    }), { status: 200 })) as any;

    const run = await runAgent(agent, {}, { persist: false });
    expect(run.ok).toBe(false);
    expect(run.output).toBeNull();
    expect(run.error).toMatch(/schema/i);
  });

  it("rejects invalid input via Zod without invoking the provider", async () => {
    const agent = defineAgent({
      name: "strictInput",
      system: "test",
      input: z.object({ n: z.number() }),
      output: z.object({ ok: z.boolean() }),
      buildPrompt: () => "prompt",
    });

    const fetchStub = vi.fn();
    global.fetch = fetchStub as any;

    const run = await runAgent(agent, { n: "not a number" as any }, { persist: false });
    expect(run.ok).toBe(false);
    expect(run.error).toMatch(/Invalid agent input/);
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it("returns error when no provider is configured", async () => {
    stubEnv("OPENAI_API_KEY", undefined);
    const agent = defineAgent({
      name: "noProvider",
      system: "test",
      input: z.object({}),
      output: z.object({ ok: z.boolean() }),
      buildPrompt: () => "prompt",
    });

    const run = await runAgent(agent, {}, { persist: false });
    expect(run.ok).toBe(false);
    expect(run.error).toMatch(/No AI provider is configured/);
  });
});
