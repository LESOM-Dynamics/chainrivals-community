// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { USAGE_LIMITS } from "@/lib/constants";
import { parseModelJson } from "./modelJson";
import { resetMemoryUsage } from "./usage";
import { resetRateLimits } from "./rateLimit";

const callProvider = vi.fn();
vi.mock("@/lib/server/agents", () => ({ callProvider: (...args: unknown[]) => callProvider(...args), BASE_GUARDRAILS: "" }));

const { POST } = await import("@/app/api/ai/route");

const reply = (text: string, finishReason = "stop") => ({
  provider: "gemini", model: "test", usage: {}, latencyMs: 1, finishReason,
  message: { role: "assistant", text, toolCalls: [] },
});
const request = (body: Record<string, unknown>) =>
  new Request("https://chainrivals.test/api/ai", { method: "POST", headers: { "x-forwarded-for": "203.0.113.7" }, body: JSON.stringify(body) });
const scan = () => request({ prompt: "audit", maxTokens: 4000, responseFormat: "json", usageKind: "scan" });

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
    const res = await POST(request({ prompt: "explain" }));
    expect((await res.json()).text).toBe("plain prose");
    expect(callProvider).toHaveBeenCalledTimes(1);
  });
});
