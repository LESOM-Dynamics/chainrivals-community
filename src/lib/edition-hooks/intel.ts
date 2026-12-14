/**
 * Edition hooks for threat intel: the Community edition's implementation.
 * `@edition/intel` resolves to src/ee/edition-hooks/intel.ts in ChainRivals Cloud builds.
 *
 * A self-hosted install linked to ChainRivals Cloud reads the ChainRivals network feed through its
 * Cloud Link (when the linked workspace's plan includes it).
 */
import { CloudLinkError, cloudFetch, getCloudConnection } from "@/lib/server/cloudConnection/client";
import type { SourceHealth, ThreatAlert } from "@/lib/server/threatIntel";

export interface NetworkFeed {
  alerts: ThreatAlert[];
  health: SourceHealth;
}

export async function networkFeed(_orgId: string | null): Promise<NetworkFeed | null> {
  const conn = await getCloudConnection();
  if (!conn) return null;
  try {
    const data = await cloudFetch<{ alerts: ThreatAlert[] }>(conn, "/feed", { timeoutMs: 10_000 });
    const alerts = (data.alerts || []).map((a) => ({ ...a, read: false as const }));
    return { alerts, health: { id: "chainrivals-network", name: "ChainRivals network", status: "live", count: alerts.length } };
  } catch (e) {
    const status = e instanceof CloudLinkError && e.status === 402 ? "unconfigured" : "error";
    return { alerts: [], health: { id: "chainrivals-network", name: "ChainRivals network", status, count: 0, error: (e as Error).message } };
  }
}
