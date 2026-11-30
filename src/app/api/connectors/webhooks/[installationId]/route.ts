import { NextResponse } from "next/server";
import { getInstallation, loadCredentials } from "@/lib/server/connectors/resolve";
import { getConnector } from "@/lib/server/connectors/registry";
import { recordConnectorEvent } from "@/lib/server/connectors/capabilities/threatIntel";
import { notifyModules, createIncidents } from "@/lib/server/connectors/capabilities/notify";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { burstGuard } from "@/lib/server/rateLimit";
import { isInvestigatorBundled } from "@/lib/edition";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request, context: { params: Promise<{ installationId: string }> }) {
  const limited = burstGuard(request, "connectors-webhook", 120);
  if (limited) return limited;

  const { installationId } = await context.params;
  const installation = await getInstallation(installationId);
  if (!installation || installation.status === "disabled") {
    return NextResponse.json({ error: "Unknown installation." }, { status: 404 });
  }

  const adapter = getConnector(installation.provider_id);
  if (!adapter?.handleInbound) {
    return NextResponse.json({ error: "This connector does not accept inbound webhooks." }, { status: 400 });
  }

  const rawBody = await request.text();
  let credentials;
  try {
    credentials = await loadCredentials(installation);
  } catch {
    return NextResponse.json({ error: "Unable to load connector credentials." }, { status: 500 });
  }

  if (adapter.verifyWebhook && !adapter.verifyWebhook(rawBody, request.headers, credentials)) {
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 401 });
  }

  try {
    const events = await adapter.handleInbound(rawBody, request.headers, credentials);
    for (const event of events) {
      const recorded = await recordConnectorEvent(
        installation.id,
        "inbound",
        event,
        event.idempotencyKey || event.sourceEventId,
      );
      if (!recorded) continue;

      // Auto-create investigation for high/critical (Investigator ships with ChainRivals Cloud only)
      if (isInvestigatorBundled() && (event.severity === "critical" || event.severity === "high") && installation.org_id) {
        const admin = getSupabaseAdmin();
        if (admin) {
          const { data: inv } = await admin
            .from("investigations")
            .insert({
              org_id: installation.org_id,
              title: event.title,
              severity: event.severity,
              status: "open",
              summary: event.message,
              evidence: [event],
              source: "connector",
              phase: "intake",
              description: event.message,
              chains: event.entities?.chain ? [String(event.entities.chain)] : [],
            })
            .select("id")
            .single();
          if (inv?.id) {
            // Prefer Investigator for case-driven incident routing; fall back to threat_monitor grants.
            await createIncidents({
              orgId: installation.org_id,
              moduleId: "investigator",
              payload: {
                title: event.title,
                body: event.message,
                severity: event.severity,
                labels: ["chainrivals", "investigator", event.source],
              },
            });
            await notifyModules({
              orgId: installation.org_id,
              moduleId: "investigator",
              payload: {
                title: `[${event.severity.toUpperCase()}] ${event.title}`,
                body: event.message,
                severity: event.severity,
              },
              enqueue: true,
            });
            await notifyModules({
              orgId: installation.org_id,
              moduleId: "threat_monitor",
              payload: {
                title: `[${event.severity.toUpperCase()}] ${event.title}`,
                body: event.message,
                severity: event.severity,
              },
              enqueue: true,
            });
          }
        }
      }
    }
    return NextResponse.json({ received: true, events: events.length });
  } catch (error: any) {
    console.error("Connector webhook failed", error);
    return NextResponse.json({ error: error?.message || "Webhook processing failed." }, { status: 500 });
  }
}
