import { NextResponse } from "next/server";
import { identifyCaller } from "@/lib/server/usage";
import { burstGuard } from "@/lib/server/rateLimit";
import { requireBriefsEditor } from "@/lib/server/briefs/authz";
import { briefsErrorResponse } from "@/lib/server/briefs/http";
import { listSubscribers } from "@/lib/server/briefs/queries";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const limited = burstGuard(request, "briefs-studio-subs", 30);
  if (limited) return limited;
  const caller = await identifyCaller(request);
  const access = await requireBriefsEditor(caller.userId);
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  const result = await listSubscribers(200);
  if (result.ok === false) return briefsErrorResponse(result);

  const url = new URL(request.url);
  if (url.searchParams.get("format") === "csv") {
    const lines = ["email,status,source,created_at,confirmed_at"];
    for (const s of result.subscribers) {
      lines.push(
        [s.email, s.status, s.source || "", s.created_at, s.confirmed_at || ""]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(","),
      );
    }
    return new NextResponse(lines.join("\n"), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="briefs-subscribers.csv"',
      },
    });
  }

  return NextResponse.json({
    ok: true,
    subscribers: result.subscribers.map((s) => ({
      id: s.id,
      email: s.email,
      status: s.status,
      source: s.source,
      created_at: s.created_at,
      confirmed_at: s.confirmed_at,
    })),
  });
}
