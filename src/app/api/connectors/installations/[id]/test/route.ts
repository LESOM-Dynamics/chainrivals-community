import { NextResponse } from "next/server";
import { identifyCaller } from "@/lib/server/usage";
import { canManageSystemConnectors, isOrgAdmin } from "@/lib/server/connectors/orgs";
import { getInstallation } from "@/lib/server/connectors/resolve";
import { testInstallation } from "@/lib/server/connectors/installations";
import { burstGuard } from "@/lib/server/rateLimit";

export const runtime = "nodejs";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const limited = burstGuard(request, "connectors-test", 20);
  if (limited) return limited;
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const { id } = await context.params;
  const installation = await getInstallation(id);
  if (!installation) return NextResponse.json({ error: "Not found." }, { status: 404 });
  if (installation.scope === "system") {
    if (!(await canManageSystemConnectors(caller.userId))) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }
  } else if (installation.org_id && !(await isOrgAdmin(caller.userId, installation.org_id))) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }
  const result = await testInstallation(id);
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
