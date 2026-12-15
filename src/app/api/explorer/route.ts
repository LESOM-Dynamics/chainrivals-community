import { NextResponse } from "next/server";
import { burstGuard } from "@/lib/server/rateLimit";
import { ALLOWED_EVM_ACTIONS, fetchEcosystemProgram, fetchEvmExplorer, type EcosystemProgramInput } from "@/lib/server/programFetch";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const limited = burstGuard(request, "explorer", 120);
  if (limited) return limited;
  try {
    const body = await request.json();
    if (body?.ecosystem) {
      return NextResponse.json(await fetchEcosystemProgram(body as EcosystemProgramInput));
    }
    if (!ALLOWED_EVM_ACTIONS.has(body?.action) || typeof body?.address !== "string") {
      return NextResponse.json({ error: "Unsupported explorer request." }, { status: 400 });
    }
    const { status, data, issue } = await fetchEvmExplorer({ action: body.action, address: body.address, chainid: body.chainid });
    if (issue) {
      // Etherscan reports bad keys, rate limits and unsupported chains as HTTP 200; surface them as errors.
      return NextResponse.json(
        { ...(data && typeof data === "object" ? data : {}), error: issue.message, code: issue.code, hint: issue.hint },
        { status: status === 200 ? 502 : status },
      );
    }
    return NextResponse.json(data, { status });
  } catch (error) {
    console.error("Explorer route error", error);
    return NextResponse.json({ error: "Unable to fetch explorer data." }, { status: 500 });
  }
}
