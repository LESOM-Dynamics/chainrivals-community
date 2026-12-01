/**
 * Next.js server start hook. Starts the anonymous install heartbeat for long-running
 * self-hosted servers (it is a no-op on ChainRivals Cloud, outside production, or when
 * CHAINRIVALS_TELEMETRY=off). Serverless deployments also send it from the daily cron.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startHeartbeatLoop } = await import("@/lib/server/telemetry/heartbeat");
  startHeartbeatLoop();
}
