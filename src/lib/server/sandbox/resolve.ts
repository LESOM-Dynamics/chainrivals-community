import type { ModuleId } from "@/lib/server/connectors/types";
import { findInstallationsForCapability } from "@/lib/server/connectors/resolve";
import {
  createSandboxProvider,
  EXPERIMENTAL_SANDBOX_PROVIDERS,
  isSandboxProviderId,
  sandboxCandidatesFromEnv,
  SANDBOX_PROVIDER_EGRESS,
  SANDBOX_PROVIDER_NAMES,
} from "./registry";
import { failoverCandidates, orderBySafety, type SandboxCandidate } from "./failover";
import { computeCandidate } from "@/lib/server/compute/candidates";
import type { SandboxProvider, SandboxProviderId } from "./types";

export const SANDBOX_CAPABILITY = "sandbox.execute";

export interface ResolvedSandbox {
  provider: SandboxProvider;
  providerId: SandboxProviderId;
  source: "connector" | "env";
  installationId?: string;
  /** Tried in order if `provider` cannot start a sandbox (see failover.ts). Empty when a provider was picked explicitly. */
  fallbacks: SandboxCandidate[];
}

export interface AvailableSandbox {
  providerId: SandboxProviderId;
  name: string;
  source: "connector" | "env";
}

function preferredProvider(): string {
  return (process.env.SANDBOX_PROVIDER || "").trim();
}

/** Experimental providers (Dock) never run Investigator evidence. */
function allowedFor(moduleId: ModuleId, id: SandboxProviderId): boolean {
  return !(moduleId === "investigator" && EXPERIMENTAL_SANDBOX_PROVIDERS.has(id));
}

/** Connected sandbox providers granted to `moduleId` (Connectors) and env providers, default choice first (see orderBySafety). */
export async function listAvailableSandboxes(moduleId: ModuleId, orgId?: string | null): Promise<AvailableSandbox[]> {
  const out: AvailableSandbox[] = [];
  const installs = await findInstallationsForCapability(SANDBOX_CAPABILITY, moduleId, orgId).catch(() => []);
  for (const { installation } of installs) {
    if (isSandboxProviderId(installation.provider_id) && allowedFor(moduleId, installation.provider_id) && !out.some((o) => o.providerId === installation.provider_id)) {
      out.push({ providerId: installation.provider_id, name: SANDBOX_PROVIDER_NAMES[installation.provider_id], source: "connector" });
    }
  }
  for (const env of sandboxCandidatesFromEnv()) {
    if (allowedFor(moduleId, env.id) && !out.some((o) => o.providerId === env.id)) out.push({ providerId: env.id, name: SANDBOX_PROVIDER_NAMES[env.id], source: "env" });
  }
  const compute = await computeCandidate(moduleId, orgId).catch(() => null);
  const computeEgress = compute?.provider.egressEnforcement;
  if (compute) out.push({ providerId: "chainrivals_compute", name: `${SANDBOX_PROVIDER_NAMES.chainrivals_compute.replace("your machine", compute.agent.name)}`, source: "connector" });
  const preferred = preferredProvider();
  return orderBySafety(
    out,
    (o) => (o.providerId === "chainrivals_compute" && computeEgress ? computeEgress : SANDBOX_PROVIDER_EGRESS[o.providerId]),
    (o) => o.providerId === preferred,
  );
}

/** All usable candidates: connector installations first (in grant order), then env-configured providers. */
async function allCandidates(moduleId: ModuleId, orgId?: string | null): Promise<SandboxCandidate[]> {
  const out: SandboxCandidate[] = [];
  const installs = await findInstallationsForCapability(SANDBOX_CAPABILITY, moduleId, orgId).catch(() => []);
  for (const { installation, credentials } of installs) {
    if (!isSandboxProviderId(installation.provider_id) || !allowedFor(moduleId, installation.provider_id) || out.some((c) => c.providerId === installation.provider_id)) continue;
    const id = installation.provider_id as SandboxProviderId;
    out.push({ provider: createSandboxProvider(id, credentials), providerId: id, source: "connector", installationId: installation.id });
  }
  for (const env of sandboxCandidatesFromEnv()) {
    if (!allowedFor(moduleId, env.id) || out.some((c) => c.providerId === env.id)) continue;
    out.push({ provider: createSandboxProvider(env.id, env.credentials), providerId: env.id, source: "env" });
  }
  // Paired machines (ChainRivals Compute) count as a connection the org made.
  const compute = await computeCandidate(moduleId, orgId).catch(() => null);
  if (compute) out.push({ provider: compute.provider, providerId: "chainrivals_compute", source: "connector" });
  return out;
}

export async function resolveSandbox(opts: {
  moduleId: ModuleId;
  orgId?: string | null;
  providerId?: string;
}): Promise<ResolvedSandbox | null> {
  const preferred = preferredProvider();
  const candidates = orderBySafety(
    await allCandidates(opts.moduleId, opts.orgId),
    (c) => c.provider.egressEnforcement,
    (c) => c.providerId === preferred,
  );
  const primary = opts.providerId ? candidates.find((c) => c.providerId === opts.providerId) : candidates[0];
  if (!primary) return null;
  const others = candidates.filter((c) => c !== primary);
  return { ...primary, fallbacks: opts.providerId ? [] : failoverCandidates(primary, others) };
}
