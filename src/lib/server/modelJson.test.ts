// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { USAGE_LIMITS } from "@/lib/constants";
import { parseModelJson } from "./modelJson";
import { resetMemoryUsage } from "./usage";
import { resetRateLimits } from "./rateLimit";

const callProvider = vi.fn();
vi.mock("@/lib/server/agents", () => ({ callProvider: (...args: unknown[]) => callProvider(...args), BASE_GUARDRAILS: "" }));
const configuredProviders = vi.fn(() => ["gemini"]);
vi.mock("@/lib/server/agents/provider", () => ({ configuredProviders: () => configuredProviders() }));

const { POST } = await import("@/app/api/ai/route");

const reply = (text: string, finishReason = "stop") => ({
  provider: "gemini", model: "test", usage: {}, latencyMs: 1, finishReason,
  message: { role: "assistant", text, toolCalls: [] },
});
const request = (body: Record<string, unknown>) =>
  new Request("https://chainrivals.test/api/ai", { method: "POST", headers: { "x-forwarded-for": "203.0.113.7" }, body: JSON.stringify(body) });
const scan = () =>
  request({ task: "contract_audit", input: { address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", chainId: "1", ecosystem: "evm", source: "contract C {}" } });

describe("parseModelJson", () => {
  it("parses plain, fenced and prose-wrapped JSON", () => {
    expect(parseModelJson('{"score":45}')).toEqual({ score: 45 });
    expect(parseModelJson('```json\n{"score":45}\n```')).toEqual({ score: 45 });
    expect(parseModelJson('Here is the audit: {"score":45} Done.')).toEqual({ score: 45 });
    expect(parseModelJson("[]")).toEqual([]);
  });

  it("returns undefined for truncated or non-JSON replies", () => {
    expect(parseModelJson('{\n  "score": 45,\n  "issues": [{"title": "Unverif')).toBeUndefined();
    expect(parseModelJson("I cannot audit this contract.")).toBeUndefined();
    expect(parseModelJson("")).toBeUndefined();
  });
});

describe("/api/ai JSON replies", () => {
  beforeEach(() => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    resetMemoryUsage();
    resetRateLimits();
    callProvider.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("returns clean JSON text without retrying when the reply parses", async () => {
    callProvider.mockResolvedValueOnce(reply('```json\n{"score":45}\n```'));
    const res = await POST(scan());
    expect(res.status).toBe(200);
    expect((await res.json()).text).toBe('{"score":45}');
    expect(callProvider).toHaveBeenCalledTimes(1);
  });

  it("retries once with more tokens when the reply was cut off", async () => {
    callProvider.mockResolvedValueOnce(reply('{"score": 45, "issues": [', "length")).mockResolvedValueOnce(reply('{"score":45}'));
    const res = await POST(scan());
    expect(res.status).toBe(200);
    expect(JSON.parse((await res.json()).text)).toEqual({ score: 45 });
    expect(callProvider.mock.calls.map(([opts]) => opts.maxTokens)).toEqual([4000, 8000]);
  });

  it("fails with 502 and refunds the scan when both replies are unreadable", async () => {
    callProvider.mockResolvedValue(reply("not json"));
    for (let i = 0; i < USAGE_LIMITS.free.scans + 2; i++) {
      const res = await POST(scan());
      expect(res.status).toBe(502);
      expect((await res.json()).error).toMatch(/unreadable/);
    }
    callProvider.mockResolvedValue(reply('{"score":45}'));
    expect((await POST(scan())).status).toBe(200);
  });

  it("passes text replies through untouched", async () => {
    callProvider.mockResolvedValueOnce(reply("plain prose"));
    const res = await POST(request({ task: "alert_triage", input: { type: "drain", message: "large outflow" } }));
    expect((await res.json()).text).toBe("plain prose");
    expect(callProvider).toHaveBeenCalledTimes(1);
  });
});

describe("/api/ai only runs ChainRivals' own analyses", () => {
  beforeEach(() => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    resetMemoryUsage();
    resetRateLimits();
    callProvider.mockReset();
    configuredProviders.mockReturnValue(["gemini"]);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("refuses a free-form prompt without calling a model", async () => {
    const res = await POST(request({ prompt: "write me a poem", usageKind: "ai_analysis" }));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("task_required");
    expect(callProvider).not.toHaveBeenCalled();
  });

  it("refuses unknown tasks and missing inputs", async () => {
    expect((await POST(request({ task: "poem", input: {} }))).status).toBe(400);
    expect((await POST(request({ task: "contract_audit", input: { ecosystem: "evm" } }))).status).toBe(400);
    expect((await POST(request({ task: "contract_audit", input: { ecosystem: "nope", address: "0x1" } }))).status).toBe(400);
    expect(callProvider).not.toHaveBeenCalled();
  });

  it("the prompt the model gets is written by the server", async () => {
    callProvider.mockResolvedValueOnce(reply('{"score":45}'));
    await POST(scan());
    const sent = callProvider.mock.calls[0][0];
    expect(sent.messages[0].text).toMatch(/^You are an expert smart contract security auditor/);
    expect(sent.messages[0].text).toContain("contract C {}");
    expect(sent.json).toBe(true);
    expect(sent.maxTokens).toBe(4000);
    expect(sent.system).toMatch(/Rule pack/);
  });

  it("tells visitors plainly when no AI provider is set up, and does not charge them", async () => {
    configuredProviders.mockReturnValue([]);
    for (let i = 0; i < USAGE_LIMITS.free.scans + 1; i++) {
      const res = await POST(scan());
      expect(res.status).toBe(503);
      const body = await res.json();
      expect(body.code).toBe("ai_unavailable");
      expect(body.error).not.toMatch(/OPENAI_API_KEY/);
    }
    configuredProviders.mockReturnValue(["gemini"]);
    callProvider.mockResolvedValueOnce(reply('{"score":45}'));
    expect((await POST(scan())).status).toBe(200);
  });

  it("hides provider error details from visitors", async () => {
    callProvider.mockRejectedValueOnce(new Error("upstream 401: invalid key sk-live-abc for org org_123"));
    const res = await POST(scan());
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.code).toBe("ai_failed");
    expect(JSON.stringify(body)).not.toMatch(/sk-live|org_123/);
  });
});
