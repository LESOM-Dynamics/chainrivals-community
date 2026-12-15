import { findInstallationsForCapability } from "../resolve";
import { getConnector } from "../registry";
import type { AnchorRequest, AnchorResult, ConnectorCredentials, ModuleId } from "../types";

/**
 * Notarisation through whichever connectors a workspace granted `evidence.anchor` to the
 * module (KeyStone today; any provider implementing anchor() plugs in the same way).
 * Without an installation, KEYSTONE_URL + KEYSTONE_API_KEY on the server act as a fallback.
 */

export interface AnchorProvider {
  providerId: string;
  installationId: string;
  credentials: ConnectorCredentials;
  config: Record<string, unknown>;
}

export function envAnchorProvider(): AnchorProvider | null {
  const url = process.env.KEYSTONE_URL?.trim();
  const key = process.env.KEYSTONE_API_KEY?.trim();
  if (!url || !key) return null;
  return {
    providerId: "keystone",
    installationId: "env:keystone",
    credentials: {
      base_url: url,
      api_key: key,
      ...(process.env.KEYSTONE_ORG || process.env.KEYSTONE_TENANT_ID ? { org: process.env.KEYSTONE_ORG || process.env.KEYSTONE_TENANT_ID } : {}),
      ...(process.env.KEYSTONE_ANCHOR_TARGETS ? { anchor_targets: process.env.KEYSTONE_ANCHOR_TARGETS } : {}),
      ...(process.env.KEYSTONE_WEB_URL ? { web_url: process.env.KEYSTONE_WEB_URL } : {}),
    },
    config: {},
  };
}

export async function anchorProviders(orgId: string | null, moduleId: ModuleId = "investigator", capability = "evidence.anchor"): Promise<AnchorProvider[]> {
  const out: AnchorProvider[] = [];
  try {
    for (const { installation, credentials } of await findInstallationsForCapability(capability, moduleId, orgId)) {
      const adapter = getConnector(installation.provider_id);
      if (!adapter?.anchor) continue;
      out.push({ providerId: installation.provider_id, installationId: installation.id, credentials, config: installation.config || {} });
    }
  } catch {
    /* connectors table unavailable: fall through to env */
  }
  if (!out.some((p) => p.providerId === "keystone")) {
    const env = envAnchorProvider();
    if (env) out.push(env);
  }
  return out;
}

export async function anchorWith(provider: AnchorProvider, request: AnchorRequest): Promise<AnchorResult> {
  const adapter = getConnector(provider.providerId);
  if (!adapter?.anchor) return { externalId: null, status: "failed", receipts: [], error: `${provider.providerId} cannot anchor.` };
  try {
    return await adapter.anchor(request, provider.credentials, provider.config);
  } catch (error: any) {
    return { externalId: null, status: "failed", receipts: [], error: error?.message || "Anchor failed." };
  }
}

export async function anchorStatusWith(provider: AnchorProvider, externalId: string): Promise<AnchorResult> {
  const adapter = getConnector(provider.providerId);
  if (!adapter?.anchorStatus) return { externalId, status: "pending", receipts: [] };
  try {
    return await adapter.anchorStatus(externalId, provider.credentials, provider.config);
  } catch (error: any) {
    return { externalId, status: "pending", receipts: [], error: error?.message || "Status check failed." };
  }
}
