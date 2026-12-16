import { NextResponse } from "next/server";
import { callProvider, BASE_GUARDRAILS } from "@/lib/server/agents";
import { metered } from "@/lib/server/usage";
import { burstGuard } from "@/lib/server/rateLimit";
import { parseModelJson } from "@/lib/server/modelJson";
import { buildAiTask } from "@/lib/server/aiTasks";
import { configuredProviders } from "@/lib/server/agents/provider";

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
  const { task, input } = body ?? {};
  if (body && typeof body === "object" && "prompt" in body) {
    return NextResponse.json(
      { error: "Free-form prompts are not accepted. Send { task, input } for one of ChainRivals' analyses.", code: "task_required" },
      { status: 400 },
    );
  }
  const built = buildAiTask(task, input);
  if ("error" in built) return NextResponse.json({ error: built.error, code: "invalid_task" }, { status: 400 });

  // A server without any AI provider: say so plainly, before anything is metered.
  if (configuredProviders().length === 0) {
    return NextResponse.json(
      { error: "AI analysis is not set up on this ChainRivals server, so no AI review was run.", code: "ai_unavailable" },
      { status: 503 },
    );
  }

  return metered(request, built.usageKind, async () => {
    try {
      const system = [
        BASE_GUARDRAILS,
        "You are ChainRivals, a careful blockchain security analyst.",
        built.ecosystem ? `Audit ecosystem: ${String(built.ecosystem).toUpperCase()}.` : "",
        built.rulePack ? `Rule pack:\n${built.rulePack}` : "",
      ].filter(Boolean).join("\n\n");

      const json = built.json;
      const bounded = built.maxTokens;
      const call = (tokens: number) => callProvider({
        system,
        messages: [{ role: "user", text: built.prompt }],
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
      // Provider errors can carry internal detail; visitors get a plain message.
      if (/No AI provider is configured/.test(String(error?.message))) {
        return NextResponse.json({ error: "AI analysis is not set up on this ChainRivals server, so no AI review was run.", code: "ai_unavailable" }, { status: 503 });
      }
      return NextResponse.json({ error: "The AI analysis could not be completed. This run was not counted; please try again.", code: "ai_failed" }, { status: 502 });
    }
  });
}
