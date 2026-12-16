import { NextResponse } from "next/server";
import { processDeliveryQueue } from "@/lib/server/connectors/capabilities/notify";
import { sweepMonitors } from "@/lib/server/monitors";
import { pollMonitorLogs } from "@/lib/server/monitorStream/poll";
import { maybeSendHeartbeat } from "@/lib/server/telemetry/heartbeat";
import { syncRemoteJobs } from "@/lib/server/compute/remote";
import { syncDueVantaInstallations } from "@/lib/server/compliance/vantaSync";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Scheduled job (Vercel Cron, or host cron for Docker installs):
 * 1. match Threat Monitor alerts against users' monitored contracts and queue notifications,
 *    and read the contracts' own on-chain events (ownership, upgrades, outflows) since the last run
 *    — the polling fallback for real-time monitors (see docs/MONITORING.md),
 * 2. deliver queued connector notifications,
 * 3. send the anonymous install heartbeat (self-hosted Community installs; see docs/TELEMETRY.md),
 * 4. on an install linked to ChainRivals Cloud, pull results and findings of its always-on jobs,
 * 5. push compliance evidence to connected Vanta tenants whose last sync is older than
 *    VANTA_SYNC_INTERVAL_MINUTES (default 60; schedule this route hourly for hourly syncs).
 */
export async function GET(request: Request) {
  const auth = request.headers.get("authorization");
  const secret = process.env.CRON_SECRET;
  if (secret && auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  const monitors = await sweepMonitors().catch((error) => {
    console.error("Monitor sweep failed", error);
    return null;
  });
  const chainEvents = await pollMonitorLogs().catch((error) => {
    console.error("Monitor log poll failed", error);
    return null;
  });
  const result = await processDeliveryQueue(25);
  const heartbeat = await maybeSendHeartbeat("cron").catch(() => "error" as const);
  const cloudJobs = await syncRemoteJobs({ force: true }).catch(() => null);
  const vanta = await syncDueVantaInstallations().catch((error) => {
    console.error("Vanta sync failed", error);
    return null;
  });
  return NextResponse.json({ ...result, monitors, chainEvents, heartbeat, cloudJobs, vanta });
}
