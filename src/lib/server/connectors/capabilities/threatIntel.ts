import {
  collectThreatIntel,
  configuredSources,
  type ThreatAlert,
  type ThreatIntelResult,
} from "@/lib/server/threatIntel";
import { findInstallationsForCapability, loadCredentials } from "../resolve";
import { getConnector } from "../registry";
import type { CanonicalEvent, ModuleId } from "../types";
import { listInstallations } from "../resolve";

function eventToAlert(event: CanonicalEvent): ThreatAlert {
  return {
    id: event.id,
    sev: event.severity,
    type: event.type,
    proto: String((event.raw as any)?.protocol || (event.raw as any)?.project || event.source || "Unknown"),
    chain: event.entities?.chain || "Unknown",
    src: event.source,
    addr: event.entities?.address || "",
    msg: event.message,
    ts: event.occurredAt,
    tx: event.entities?.tx || "",
    read: false,
    usdAtRisk: (event.raw as any)?.usdAtRisk != null || (event.raw as any)?.loss != null
      ? String((event.raw as any).usdAtRisk ?? (event.raw as any).loss)
      : null,
  };
}

/** Pull threat intel from Marketplace installations + legacy env/BYOK sources. */
export async function collectThreatIntelViaConnectors(opts?: {
  orgId?: string | null;
  moduleId?: ModuleId;
  byokSources?: Parameters<typeof collectThreatIntel>[0];
}): Promise<ThreatIntelResult> {
  const moduleId = opts?.moduleId || "threat_monitor";
  const connectorAlerts: ThreatAlert[] = [];
  const sources: ThreatIntelResult["sources"] = [];

  const matched = await findInstallationsForCapability("threat.intel.pull", moduleId, opts?.orgId);
  for (const { installation, credentials } of matched) {
    const adapter = getConnector(installation.provider_id);
    if (!adapter?.pull) continue;
    try {
      const events = await adapter.pull(credentials, installation.config || {});
      connectorAlerts.push(...events.map(eventToAlert));
      sources.push({
        id: installation.id,
        name: adapter.manifest.name,
        status: "live",
        count: events.length,
      });
    } catch (error: any) {
      sources.push({
        id: installation.id,
        name: adapter.manifest.name,
        status: "error",
        count: 0,
        error: error?.message || "Pull failed",
      });
    }
  }

  // Also surface env-synthesized forta/generic when no matching installation exists.
  const installations = await listInstallations({ orgId: opts?.orgId, includeSystem: true });
  const hasFortaInstall = installations.some((i) => i.provider_id === "forta" && i.status === "connected");
  const legacySources = [...configuredSources(), ...(opts?.byokSources || [])];
  const legacy = await collectThreatIntel(legacySources, !hasFortaInstall);

  const seen = new Set<string>();
  const alerts = [...connectorAlerts, ...legacy.alerts].filter((alert) => {
    const key = `${alert.tx || alert.id}:${alert.type}:${alert.src}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // Prefer connector source health; merge legacy sources that aren't duplicated.
  const sourceIds = new Set(sources.map((s) => s.name.toLowerCase()));
  for (const source of legacy.sources) {
    if (!sourceIds.has(source.name.toLowerCase())) sources.push(source);
  }

  const configured = sources.length > 0 || legacy.configured || connectorAlerts.length > 0;
  return {
    configured,
    alerts: alerts.sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts)).slice(0, 200),
    sources,
  };
}

export async function recordConnectorEvent(
  installationId: string,
  kind: string,
  payload: unknown,
  externalId?: string,
): Promise<boolean> {
  const { getSupabaseAdmin } = await import("@/lib/server/supabaseAdmin");
  const admin = getSupabaseAdmin();
  if (!admin) return false;
  const { error } = await admin.from("connector_events").insert({
    installation_id: installationId,
    kind,
    payload: payload ?? {},
    external_id: externalId || null,
  });
  return !error;
}

export { loadCredentials };
