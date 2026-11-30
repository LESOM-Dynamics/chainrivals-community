import { NextResponse } from "next/server";
import { burstGuard } from "@/lib/server/rateLimit";
import { metered } from "@/lib/server/usage";
import { isForkSimConfigured, runForkSimulation } from "@/lib/server/simulation/forkRunner";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const limited = burstGuard(request, "simulation", 4);
  if (limited) return limited;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!(body as any)?.authorized) {
    return NextResponse.json(
      { error: "Authorization required. Confirm you are allowed to test this contract on a fork." },
      { status: 403 },
    );
  }

  if (!isForkSimConfigured()) {
    return NextResponse.json(
      {
        error:
          "Fork simulation is not configured. Set TENDERLY_ACCESS_KEY + TENDERLY_ACCOUNT_SLUG + TENDERLY_PROJECT_SLUG, or EVM_FORK_RPC_URL.",
        configured: false,
      },
      { status: 503 },
    );
  }

  return metered(request, "ai_analysis", async () => {
    try {
      const result = await runForkSimulation(body);
      if (result.outcome === "error" && !result.ok) {
        return NextResponse.json(result, { status: result.error?.includes("Invalid") ? 400 : 500 });
      }
      return NextResponse.json(result);
    } catch (error: any) {
      console.error("Simulation route error", error);
      return NextResponse.json({ error: error?.message || "Unable to run fork simulation." }, { status: 500 });
    }
  });
}

export async function GET() {
  return NextResponse.json({
    configured: isForkSimConfigured(),
    scope: "evm-fork-only",
    disclaimer: "Fork only — no mainnet transactions.",
  });
}
