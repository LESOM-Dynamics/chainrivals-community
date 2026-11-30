import { NextResponse } from "next/server";
import { callProvider, BASE_GUARDRAILS } from "@/lib/server/agents";
import { metered } from "@/lib/server/usage";
import { burstGuard } from "@/lib/server/rateLimit";
import { parseModelJson } from "@/lib/server/modelJson";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const limited = burstGuard(request, "ai", 20);
  if (limited) return limited;

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const { prompt, maxTokens = 3000, responseFormat, ecosystem, rulePack, usageKind } = body ?? {};
  if (typeof prompt !== "string" || !prompt.trim()) {
    return NextResponse.json({ error: "A prompt is required." }, { status: 400 });
  }

  return metered(request, usageKind === "scan" ? "scan" : "ai_analysis", async () => {
    try {
      const system = [
        BASE_GUARDRAILS,
        "You are ChainRivals, a careful blockchain security analyst.",
        ecosystem ? `Audit ecosystem: ${String(ecosystem).toUpperCase()}.` : "",
        rulePack ? `Rule pack:\n${rulePack}` : "",
      ].filter(Boolean).join("\n\n");

      const json = responseFormat === "json";
      const bounded = Math.min(Math.max(Number(maxTokens) || 3000, 256), 8000);
      const call = (tokens: number) => callProvider({
        system,
        messages: [{ role: "user", text: prompt }],
        maxTokens: tokens,
        json,
      });
      let response = await call(bounded);
      let text = response.message.text;

      if (json) {
        // Models occasionally return truncated or malformed JSON. Retry once (with more
        // room if the reply hit the token limit), then fail so metered() refunds the unit
        // instead of the client rendering defaults as if they were a real result.
        let parsed = parseModelJson(text);
        if (parsed === undefined) {
          response = await call(response.finishReason === "length" ? Math.min(bounded * 2, 8000) : bounded);
          parsed = parseModelJson(response.message.text);
        }
        if (parsed === undefined) {
          console.error("AI route: unreadable JSON reply", { provider: response.provider, finishReason: response.finishReason });
          return NextResponse.json(
            { error: "The AI returned an unreadable answer, so no result was produced and this run was not counted. Please try again." },
            { status: 502 },
          );
        }
        text = JSON.stringify(parsed);
      }

      return NextResponse.json({
        text,
        provider: response.provider,
        model: response.model,
        usage: response.usage,
        latencyMs: response.latencyMs,
      });
    } catch (error: any) {
      console.error("AI route error", error);
      return NextResponse.json({ error: error?.message || "Unable to run AI analysis." }, { status: 500 });
    }
  });
}
