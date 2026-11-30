import { NextResponse } from "next/server";
import { identifyCaller } from "@/lib/server/usage";
import { ensurePersonalOrg } from "@/lib/server/connectors/orgs";
import { notifyModules, createIncidents } from "@/lib/server/connectors/capabilities/notify";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { burstGuard } from "@/lib/server/rateLimit";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const limited = burstGuard(request, "notify", 30);
  if (limited) return limited;
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in required." }, { status: 401 });

  let body: {
    title?: string;
    body?: string;
    severity?: string;
    url?: string;
    createIncident?: boolean;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (!body.title || !body.body) {
    return NextResponse.json({ error: "title and body are required." }, { status: 400 });
  }

  const admin = getSupabaseAdmin();
  const { data: profile } = admin
    ? await admin.from("profiles").select("email").eq("id", caller.userId).maybeSingle()
    : { data: null };
  const orgId = await ensurePersonalOrg(caller.userId, profile?.email);

  const notifications = await notifyModules({
    orgId,
    moduleId: "threat_monitor",
    payload: {
      title: body.title,
      body: body.body,
      severity: body.severity,
      url: body.url,
    },
    enqueue: true,
  });

  const incidents = body.createIncident
    ? await createIncidents({
        orgId,
        moduleId: "threat_monitor",
        payload: {
          title: body.title,
          body: body.body,
          severity: body.severity,
          labels: ["chainrivals"],
        },
      })
    : [];

  if (notifications.length === 0 && incidents.length === 0) {
    return NextResponse.json(
      {
        error: "No notify/incident connectors are granted to Threat Monitor.",
        code: "connector_required",
        providers: ["slack", "pagerduty", "linear", "jira"],
      },
      { status: 400 },
    );
  }

  return NextResponse.json({ notifications, incidents });
}
