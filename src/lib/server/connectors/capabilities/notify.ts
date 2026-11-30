import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { findInstallationsForCapability } from "../resolve";
import { getConnector } from "../registry";
import type { IncidentPayload, ModuleId, NotifyPayload } from "../types";

export async function enqueueDelivery(input: {
  installationId: string;
  capability: string;
  payload: Record<string, unknown>;
}): Promise<void> {
  const admin = getSupabaseAdmin();
  if (!admin) return;
  await admin.from("connector_delivery_queue").insert({
    installation_id: input.installationId,
    capability: input.capability,
    payload: input.payload,
    status: "pending",
  });
}

export async function notifyModules(opts: {
  orgId?: string | null;
  moduleId?: ModuleId;
  payload: NotifyPayload;
  enqueue?: boolean;
}): Promise<Array<{ providerId: string; ok: boolean; error?: string }>> {
  const moduleId = opts.moduleId || "threat_monitor";
  const matched = await findInstallationsForCapability("notify.channel", moduleId, opts.orgId);
  const results: Array<{ providerId: string; ok: boolean; error?: string }> = [];

  for (const { installation, credentials } of matched) {
    const adapter = getConnector(installation.provider_id);
    if (!adapter?.notify) continue;
    if (opts.enqueue) {
      await enqueueDelivery({
        installationId: installation.id,
        capability: "notify.channel",
        payload: opts.payload as unknown as Record<string, unknown>,
      });
      results.push({ providerId: installation.provider_id, ok: true });
      continue;
    }
    const result = await adapter.notify(opts.payload, credentials, installation.config || {});
    results.push({ providerId: installation.provider_id, ok: result.ok, error: result.error });
  }
  return results;
}

export async function createIncidents(opts: {
  orgId?: string | null;
  moduleId?: ModuleId;
  payload: IncidentPayload;
}): Promise<Array<{ providerId: string; ok: boolean; url?: string; error?: string }>> {
  const moduleId = opts.moduleId || "threat_monitor";
  const matched = [
    ...(await findInstallationsForCapability("incident.create", moduleId, opts.orgId)),
    ...(await findInstallationsForCapability("incident.page", moduleId, opts.orgId)),
  ];
  const seen = new Set<string>();
  const results: Array<{ providerId: string; ok: boolean; url?: string; error?: string }> = [];

  for (const { installation, credentials } of matched) {
    if (seen.has(installation.id)) continue;
    seen.add(installation.id);
    const adapter = getConnector(installation.provider_id);
    if (!adapter?.createIncident) continue;
    const result = await adapter.createIncident(opts.payload, credentials, installation.config || {});
    results.push({
      providerId: installation.provider_id,
      ok: result.ok,
      url: result.url,
      error: result.error,
    });
  }
  return results;
}

export async function processDeliveryQueue(limit = 20): Promise<{ processed: number; delivered: number; failed: number }> {
  const admin = getSupabaseAdmin();
  if (!admin) return { processed: 0, delivered: 0, failed: 0 };

  const { data: jobs } = await admin
    .from("connector_delivery_queue")
    .select("*")
    .in("status", ["pending", "failed"])
    .lte("available_at", new Date().toISOString())
    .lt("attempts", 8)
    .order("available_at", { ascending: true })
    .limit(limit);

  let delivered = 0;
  let failed = 0;
  for (const job of jobs || []) {
    await admin.from("connector_delivery_queue").update({ status: "processing", attempts: job.attempts + 1 }).eq("id", job.id);
    const { data: installation } = await admin.from("connector_installations").select("*").eq("id", job.installation_id).maybeSingle();
    if (!installation) {
      await admin.from("connector_delivery_queue").update({ status: "failed", last_error: "Installation missing" }).eq("id", job.id);
      failed += 1;
      continue;
    }
    const adapter = getConnector(installation.provider_id);
    const { decryptCredentials } = await import("../vault");
    try {
      const credentials = decryptCredentials(installation.credentials_encrypted);
      let ok = false;
      let error: string | undefined;
      if (job.capability === "notify.channel" && adapter?.notify) {
        const result = await adapter.notify(job.payload as NotifyPayload, credentials, installation.config || {});
        ok = result.ok;
        error = result.error;
      } else if ((job.capability === "incident.create" || job.capability === "incident.page") && adapter?.createIncident) {
        const result = await adapter.createIncident(job.payload as IncidentPayload, credentials, installation.config || {});
        ok = result.ok;
        error = result.error;
      } else {
        error = "Unsupported capability for delivery.";
      }
      if (ok) {
        await admin.from("connector_delivery_queue").update({ status: "delivered", last_error: null }).eq("id", job.id);
        delivered += 1;
      } else {
        const delayMin = Math.min(60, 2 ** Number(job.attempts || 0));
        await admin
          .from("connector_delivery_queue")
          .update({
            status: "failed",
            last_error: error || "Delivery failed",
            available_at: new Date(Date.now() + delayMin * 60_000).toISOString(),
          })
          .eq("id", job.id);
        failed += 1;
      }
    } catch (error: any) {
      await admin
        .from("connector_delivery_queue")
        .update({
          status: "failed",
          last_error: error?.message || "Delivery exception",
          available_at: new Date(Date.now() + 5 * 60_000).toISOString(),
        })
        .eq("id", job.id);
      failed += 1;
    }
  }

  return { processed: (jobs || []).length, delivered, failed };
}
