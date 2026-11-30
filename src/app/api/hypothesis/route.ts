import { NextResponse } from "next/server";
import { runHypothesisEngine, type HypothesisEngineInput } from "@/lib/server/agents/cells/hypothesisEngine";
import { metered } from "@/lib/server/usage";
import { burstGuard } from "@/lib/server/rateLimit";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const limited = burstGuard(request, "hypothesis", 6);
  if (limited) return limited;

  let body: Partial<HypothesisEngineInput>;
  try {
    body = (await request.json()) as Partial<HypothesisEngineInput>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (!body?.address || !body?.chain || !body?.ecosystem) {
    return NextResponse.json({ error: "Address, chain, and ecosystem are required." }, { status: 400 });
  }

  return metered(request, "ai_analysis", async () => {
    try {
      const result = await runHypothesisEngine(body as HypothesisEngineInput);
      // Always return the structured body so the UI can show partial evidence and
      // mark unfinished pipelines via result.ok (never a false all-clear).
      if (!result.ok && !result.evidencePack && result.hypotheses.retained.length === 0) {
        const message = result.errors[0]?.error || "Hypothesis engine is temporarily unavailable.";
        return NextResponse.json({ ...result, error: message }, { status: 500 });
      }
      // HTTP 200 even when ok=false but evidence was collected — client reads result.ok.
      return NextResponse.json(result);
    } catch (error: any) {
      console.error("Hypothesis route error", error);
      return NextResponse.json({ error: error?.message || "Unable to run hypothesis engine." }, { status: 500 });
    }
  });
}
