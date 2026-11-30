import { NextResponse } from "next/server";
import { burstGuard } from "@/lib/server/rateLimit";
import { discoverAddress } from "@/lib/server/walletDiscovery";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const limited = burstGuard(request, "discover", 30);
  if (limited) return limited;

  try {
    const body = await request.json();
    const address = typeof body?.address === "string" ? body.address.trim() : "";
    if (!address) {
      return NextResponse.json({ error: "address is required." }, { status: 400 });
    }

    const chainIds = Array.isArray(body?.chainIds)
      ? body.chainIds.filter((id: unknown): id is string => typeof id === "string")
      : undefined;

    const maxDepth =
      typeof body?.maxDepth === "number"
        ? body.maxDepth
        : typeof body?.maxDepth === "string"
          ? Number(body.maxDepth)
          : undefined;

    const report = await discoverAddress({
      address,
      chainIds,
      includeInteracted: body?.includeInteracted !== false,
      includeOwned: body?.includeOwned !== false,
      includeFactory: body?.includeFactory !== false,
      maxDepth,
      refresh: Boolean(body?.refresh),
    });

    return NextResponse.json(report);
  } catch (error) {
    console.error("Discover route error", error);
    return NextResponse.json({ error: "Unable to discover related contracts." }, { status: 500 });
  }
}
