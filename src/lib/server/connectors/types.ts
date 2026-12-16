export type ConnectorCategory =
  | "billing"
  | "security_intelligence"
  | "web_research"
  | "collaboration"
  | "observability"
  | "developer"
  | "incident_management"
  | "cloud"
  | "sandbox"
  | "evidence"
  | "compliance";

export type ConnectorAuthKind = "api_key" | "oauth" | "webhook_url" | "session_byok" | "env_fallback";
export type ConnectorScope = "system" | "org" | "user";
export type InstallationStatus = "connecting" | "connected" | "error" | "disabled";
export type InstallationHealth = "unknown" | "healthy" | "degraded" | "error" | "env_fallback";

export type ModuleId =
  | "billing"
  | "threat_monitor"
  | "exploit_intel"
  | "platform"
  | "watchtower"
  | "investigator"
  | "agents";

export interface CapabilityDef {
  id: string;
  label: string;
  description?: string;
}

export interface ConnectorManifest {
  id: string;
  name: string;
  tagline: string;
  description: string;
  category: ConnectorCategory;
  icon: string;
  publisher: string;
  authKind: ConnectorAuthKind;
  capabilities: CapabilityDef[];
  compatibleModules: ModuleId[];
  docsUrl?: string;
  setupHints?: string[];
  featured?: boolean;
  comingSoon?: boolean;
  /**
   * Maturity, shown as a badge. "experimental": pre-release integration that may change or
   * break; fine for testing, not for production evidence. Omitted means stable.
   */
  stability?: "experimental" | "beta";
  /** Short explanation shown next to the badge in the connector details. */
  stabilityNote?: string;
  scope: ConnectorScope;
  /** Form fields for api_key / webhook_url auth */
  credentialFields?: Array<{
    key: string;
    label: string;
    type: "text" | "password" | "url";
    required?: boolean;
    placeholder?: string;
  }>;
}

export interface ConnectorCredentials {
  [key: string]: string;
}

export interface HealthResult {
  ok: boolean;
  health: InstallationHealth;
  message?: string;
}

export interface CanonicalEvent {
  id: string;
  idempotencyKey: string;
  source: string;
  sourceEventId?: string;
  severity: "critical" | "high" | "medium" | "low" | "info";
  type: string;
  title: string;
  message: string;
  entities?: {
    chain?: string;
    address?: string;
    tx?: string;
    repo?: string;
    service?: string;
    wallet?: string;
  };
  evidence?: unknown[];
  occurredAt: string;
  ingestedAt: string;
  investigationId?: string;
  raw?: unknown;
}

export interface NormalizedResearchHit {
  id: string;
  provider: string;
  url: string;
  title: string;
  snippet: string;
  publishedAt?: string;
  retrievedAt: string;
  score?: number;
  verificationStatus: "unverified_web";
}

export interface ResearchQuery {
  query: string;
  intent?: "exploit_discovery" | "enrich_incident" | "advisory" | "campaign" | "generic" | "watch_incidents" | "investigate";
  entities?: { protocol?: string; address?: string; chain?: string; cve?: string; tx?: string };
  filters?: { domains?: string[]; startDate?: string; endDate?: string; maxResults?: number };
  /** freshHours: prefer content crawled within this many hours (providers that support it). */
  prefer?: { depth?: "lite" | "standard" | "deep"; freshHours?: number };
}

export interface NotifyPayload {
  channel?: string;
  title: string;
  body: string;
  severity?: string;
  url?: string;
}

export interface IncidentPayload {
  title: string;
  body: string;
  severity?: string;
  labels?: string[];
  externalUrl?: string;
}

export interface ConnectorAdapter {
  manifest: ConnectorManifest;
  validateConfig?(config: Record<string, unknown>, credentials: ConnectorCredentials): string | null;
  healthCheck(credentials: ConnectorCredentials, config: Record<string, unknown>): Promise<HealthResult>;
  /** Optional pull of threat-style alerts */
  pull?(credentials: ConnectorCredentials, config: Record<string, unknown>): Promise<CanonicalEvent[]>;
  search?(query: ResearchQuery, credentials: ConnectorCredentials): Promise<NormalizedResearchHit[]>;
  fetchUrls?(urls: string[], credentials: ConnectorCredentials): Promise<NormalizedResearchHit[]>;
  notify?(payload: NotifyPayload, credentials: ConnectorCredentials, config: Record<string, unknown>): Promise<{ ok: boolean; externalId?: string; error?: string }>;
  createIncident?(payload: IncidentPayload, credentials: ConnectorCredentials, config: Record<string, unknown>): Promise<{ ok: boolean; externalId?: string; url?: string; error?: string }>;
  /** Notarise a SHA-256 hash (evidence.anchor). Returns the provider's reference and any receipts so far. */
  anchor?(request: AnchorRequest, credentials: ConnectorCredentials, config: Record<string, unknown>): Promise<AnchorResult>;
  /** Progress of an earlier anchor (evidence.anchor). */
  anchorStatus?(externalId: string, credentials: ConnectorCredentials, config: Record<string, unknown>): Promise<AnchorResult>;
  /** Look a hash up (evidence.verify): was it anchored, where, when. */
  verifyHash?(sha256: string, credentials: ConnectorCredentials, config: Record<string, unknown>): Promise<AnchorResult | null>;
  verifyWebhook?(rawBody: string, headers: Headers, credentials: ConnectorCredentials): boolean;
  handleInbound?(rawBody: string, headers: Headers, credentials: ConnectorCredentials): Promise<CanonicalEvent[]>;
}

export interface AnchorRequest {
  /** Lowercase hex SHA-256 of the thing being notarised. */
  sha256: string;
  label: string;
  /** Free-form context stored with the anchor (no secrets, no personal data). */
  metadata: Record<string, string | number | boolean | null>;
  /** Same request twice must not anchor twice. */
  idempotencyKey: string;
}

export interface AnchorReceipt {
  chain: string;
  network?: string;
  txHash?: string;
  explorerUrl?: string;
  blockTime?: string;
  status?: string;
}

export interface AnchorResult {
  externalId: string | null;
  status: "submitted" | "pending" | "anchored" | "failed";
  receipts: AnchorReceipt[];
  verifyUrl?: string | null;
  error?: string;
}

export interface InstallationRow {
  id: string;
  scope: "system" | "org";
  org_id: string | null;
  provider_id: string;
  status: InstallationStatus;
  config: Record<string, unknown>;
  credentials_encrypted: string | null;
  health: InstallationHealth;
  last_error: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface CatalogEntry extends ConnectorManifest {
  installation: null | {
    id: string;
    status: InstallationStatus;
    health: InstallationHealth;
    lastError: string | null;
    config: Record<string, unknown>;
    grants: Array<{ moduleId: ModuleId; capabilities: string[] }>;
    usingEnvFallback?: boolean;
  };
}

export const CATEGORY_LABELS: Record<ConnectorCategory, string> = {
  billing: "Billing",
  security_intelligence: "Security Intelligence",
  web_research: "Web Search & Research",
  collaboration: "Collaboration",
  observability: "Observability",
  developer: "Developer Tools",
  incident_management: "Incident Management",
  cloud: "Cloud & Infrastructure",
  sandbox: "Sandboxes & Compute",
  evidence: "Evidence & Notarisation",
  compliance: "Compliance",
};

export const MODULE_LABELS: Record<ModuleId, string> = {
  billing: "Billing",
  threat_monitor: "Threat Monitor",
  exploit_intel: "Exploit Intel",
  platform: "Platform",
  watchtower: "WatchTower",
  investigator: "Investigator",
  agents: "Agents",
};
