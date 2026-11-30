import { NextResponse } from "next/server";
import { runResearchCell, type ResearchInput } from "@/lib/server/agents/cells/researchCell";
import { metered } from "@/lib/server/usage";
import { burstGuard } from "@/lib/server/rateLimit";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const limited = burstGuard(request, "research", 6);
  if (limited) return limited;

  let body: Partial<ResearchInput>;
  try {
    body = (await request.json()) as Partial<ResearchInput>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (!body?.address || !body?.chain || !body?.ecosystem) {
    return NextResponse.json({ error: "Address, chain, and ecosystem are required." }, { status: 400 });
  }

  return metered(request, "ai_analysis", async () => {
    try {
      const result = await runResearchCell(body as ResearchInput);
      if (!result.ok && !result.review && !result.vulnerability && !result.threatPatterns && !result.provenance) {
        const message = result.errors[0]?.error || "Deep research is temporarily unavailable.";
        return NextResponse.json({ error: message }, { status: 500 });
      }
      return NextResponse.json(result);
    } catch (error: any) {
      console.error("Research route error", error);
      return NextResponse.json({ error: error?.message || "Unable to complete deep research." }, { status: 500 });
    }
  });
}
