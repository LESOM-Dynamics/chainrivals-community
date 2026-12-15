import { createHmac, timingSafeEqual } from "node:crypto";
import type { CanonicalEvent, ConnectorAdapter } from "../types";

function asEvents(source: string, items: any[]): CanonicalEvent[] {
  const now = new Date().toISOString();
  return items.map((item, index) => {
    const id = String(item.id || item.event_id || item.fingerprint || `${source}-${Date.now()}-${index}`);
    return {
      id,
      idempotencyKey: `${source}:${id}`,
      source,
      sourceEventId: id,
      severity: mapSeverity(item.level || item.severity || item.status),
      type: item.type || item.title || item.alertname || "Observability alert",
      title: item.title || item.alertname || item.message || "Observability alert",
      message: item.message || item.description || item.annotations?.description || JSON.stringify(item).slice(0, 500),
      entities: {
        service: item.service || item.tags?.service || item.labels?.service,
        repo: item.repo || item.repository,
      },
      occurredAt: item.timestamp || item.startedAt || item.startsAt || now,
      ingestedAt: now,
      raw: item,
    };
  });
}

/** Constant-time string comparison for shared secrets. */
export function secretEquals(given: string | null | undefined, expected: string): boolean {
  const a = Buffer.from(String(given ?? ""));
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function mapSeverity(value: unknown): CanonicalEvent["severity"] {
  const v = String(value || "info").toLowerCase();
  if (v.includes("crit") || v === "fatal" || v === "firing") return "critical";
  if (v.includes("error") || v === "high") return "high";
  if (v.includes("warn") || v === "medium") return "medium";
  if (v === "low") return "low";
  return "info";
}

export const sentryAdapter: ConnectorAdapter = {
  manifest: {
    id: "sentry",
    name: "Sentry",
    tagline: "Ingest application error and issue webhooks",
    description: "Receive Sentry issue alerts and correlate them with ChainRivals threat intelligence.",
    category: "observability",
    icon: "Bug",
    publisher: "ChainRivals",
    authKind: "api_key",
    scope: "org",
    featured: true,
    capabilities: [{ id: "observe.ingest", label: "Ingest observability alerts" }],
    compatibleModules: ["threat_monitor", "watchtower"],
    credentialFields: [{ key: "client_secret", label: "Webhook client secret (optional)", type: "password" }],
    setupHints: [
      "After connecting, copy the inbound webhook URL from the connector details panel.",
      "Point Sentry alert rules to that URL. Optionally set a client secret to verify sentry-hook-signature.",
    ],
  },
  async healthCheck() {
    return { ok: true, health: "healthy", message: "Ready to receive Sentry webhooks." };
  },
  verifyWebhook(rawBody, headers, credentials) {
    const secret = credentials.client_secret;
    if (!secret) return true;
    const signature = headers.get("sentry-hook-signature");
    if (!signature) return false;
    const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
    try {
      return timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
    } catch {
      return false;
    }
  },
  async handleInbound(rawBody, headers) {
    const resource = headers.get("sentry-hook-resource");
    // Installation and verification pings are not alerts.
    if (resource === "installation" || resource === "verify_installation") return [];
    const payload = JSON.parse(rawBody);
    const data = payload.data || payload;
    if (data.metric_alert) {
      const m = data.metric_alert;
      return asEvents("Sentry", [{ id: m.id, title: data.description_title || m.title || "Sentry metric alert", message: data.description_text || m.alert_rule?.name, level: payload.action === "critical" ? "critical" : payload.action === "warning" ? "warning" : "info", timestamp: m.date_detected }]);
    }
    const item = data.issue || data.event || data;
    return asEvents("Sentry", [{ ...item, message: item.message || item.culprit || item.metadata?.value || item.title }]);
  },
};

/**
 * Alertmanager webhook (version 4): severity lives in labels.severity, the name in labels.alertname,
 * text in annotations. A resolved alert is informational and gets its own id so it never reopens the
 * firing one.
 */
export function alertmanagerItems(payload: any) {
  const alerts: any[] = Array.isArray(payload?.alerts) ? payload.alerts : [payload];
  return alerts.map((a) => {
    const labels = { ...(payload?.commonLabels || {}), ...(a.labels || {}) };
    const annotations = { ...(payload?.commonAnnotations || {}), ...(a.annotations || {}) };
    const resolved = (a.status || payload?.status) === "resolved";
    return {
      id: `${a.fingerprint || labels.alertname || "alert"}:${a.startsAt || ""}:${resolved ? "resolved" : "firing"}`,
      title: `${resolved ? "Resolved: " : ""}${labels.alertname || annotations.summary || "Alertmanager alert"}`,
      message: annotations.description || annotations.summary || annotations.message || JSON.stringify(labels).slice(0, 500),
      severity: resolved ? "info" : labels.severity || labels.priority || "medium",
      service: labels.service || labels.job,
      timestamp: resolved ? a.endsAt || a.startsAt : a.startsAt,
      generatorURL: a.generatorURL,
    };
  });
}

export const alertmanagerAdapter: ConnectorAdapter = {
  manifest: {
    id: "alertmanager",
    name: "Prometheus Alertmanager",
    tagline: "Ingest Alertmanager webhook alerts",
    description: "Receive Grafana/Prometheus Alertmanager notifications for correlation with on-chain intel.",
    category: "observability",
    icon: "Activity",
    publisher: "ChainRivals",
    authKind: "api_key",
    scope: "org",
    featured: true,
    capabilities: [{ id: "observe.ingest", label: "Ingest observability alerts" }],
    compatibleModules: ["threat_monitor", "watchtower"],
    credentialFields: [{ key: "bearer_token", label: "Optional bearer token", type: "password" }],
    setupHints: [
      "After connecting, copy the inbound webhook URL and add it as an Alertmanager webhook_configs receiver.",
      "If you set a bearer token, send Authorization: Bearer <token> from Alertmanager.",
    ],
  },
  async healthCheck() {
    return { ok: true, health: "healthy", message: "Ready to receive Alertmanager webhooks." };
  },
  verifyWebhook(_raw, headers, credentials) {
    if (!credentials.bearer_token) return true;
    return secretEquals(headers.get("authorization"), `Bearer ${credentials.bearer_token}`);
  },
  async handleInbound(rawBody) {
    const payload = JSON.parse(rawBody);
    return asEvents("Alertmanager", alertmanagerItems(payload));
  },
};

export const datadogAdapter: ConnectorAdapter = {
  manifest: {
    id: "datadog",
    name: "Datadog",
    tagline: "Ingest Datadog monitor webhooks",
    description: "Receive Datadog monitor alerts and enrich them with ChainRivals intelligence.",
    category: "observability",
    icon: "LineChart",
    publisher: "ChainRivals",
    authKind: "api_key",
    scope: "org",
    featured: true,
    capabilities: [{ id: "observe.ingest", label: "Ingest observability alerts" }],
    compatibleModules: ["threat_monitor", "watchtower"],
    credentialFields: [{ key: "webhook_secret", label: "Shared webhook secret (optional)", type: "password" }],
    setupHints: [
      "After connecting, copy the inbound webhook URL into a Datadog monitor webhook notification.",
      "Optional shared secret is checked against x-datadog-signature or Authorization.",
    ],
  },
  async healthCheck() {
    return { ok: true, health: "healthy", message: "Ready to receive Datadog webhooks." };
  },
  verifyWebhook(_raw, headers, credentials) {
    if (!credentials.webhook_secret) return true;
    const secret = credentials.webhook_secret;
    return (
      secretEquals(headers.get("x-datadog-signature"), secret) ||
      secretEquals(headers.get("authorization"), secret) ||
      secretEquals(headers.get("authorization"), `Bearer ${secret}`)
    );
  },
  async handleInbound(rawBody) {
    const p = JSON.parse(rawBody);
    // Datadog's default webhook body: id, title, body, alert_type (error|warning|info|success), date, …
    const type = String(p.alert_type || p.alert_transition || p.priority || "").toLowerCase();
    const severity = /recovered|success/.test(type) ? "info" : type === "error" || type === "triggered" || type === "p1" ? "high" : type === "warning" || type === "p2" ? "medium" : p.severity || p.level || "info";
    return asEvents("Datadog", [{ ...p, id: p.id || p.event_id || p.alert_id, message: p.body || p.message || p.text, severity, timestamp: p.date ? (Number(p.date) > 1e12 ? new Date(Number(p.date)).toISOString() : new Date(Number(p.date) * 1000).toISOString()) : p.last_updated }]);
  },
};

const GITHUB_SECURITY_EVENTS: Record<string, string> = {
  dependabot_alert: "GitHub Dependabot",
  code_scanning_alert: "GitHub code scanning",
  secret_scanning_alert: "GitHub secret scanning",
  repository_vulnerability_alert: "GitHub Dependabot",
  security_advisory: "GitHub advisory",
};

/** Only security events become alerts; pings and ordinary repository events are ignored. */
export function githubItems(event: string, payload: any): CanonicalEvent[] {
  const source = GITHUB_SECURITY_EVENTS[event];
  if (!source) return [];
  if (["dismissed", "fixed", "resolved", "closed_by_user", "auto_dismissed"].includes(String(payload?.action))) return [];
  const a = payload.alert || payload.security_advisory || payload;
  const sev = a.security_advisory?.severity || a.security_vulnerability?.severity || a.rule?.security_severity_level || a.rule?.severity || a.severity || (event === "secret_scanning_alert" ? "high" : "medium");
  const title =
    a.security_advisory?.summary ||
    a.rule?.description ||
    (event === "secret_scanning_alert" ? `Exposed secret: ${a.secret_type_display_name || a.secret_type || "secret"}` : null) ||
    a.summary ||
    `${source} alert`;
  const repo = payload.repository?.full_name;
  return asEvents(source, [
    {
      id: `${repo || "repo"}#${event}#${a.number ?? a.ghsa_id ?? a.id ?? ""}`,
      title,
      message: [a.html_url, a.dependency?.package?.name && `Package: ${a.dependency.package.name}`, a.most_recent_instance?.location?.path && `File: ${a.most_recent_instance.location.path}`, a.security_advisory?.description?.slice(0, 400)].filter(Boolean).join("\n") || title,
      severity: sev,
      repo,
      timestamp: a.updated_at || a.created_at,
    },
  ]);
}

export const githubAdapter: ConnectorAdapter = {
  manifest: {
    id: "github",
    name: "GitHub",
    tagline: "Issues, Dependabot, and security advisories",
    description: "Connect a GitHub personal access token or fine-grained token to create issues and ingest Dependabot/CodeQL webhook events.",
    category: "developer",
    icon: "Github",
    publisher: "ChainRivals",
    authKind: "api_key",
    scope: "org",
    featured: true,
    capabilities: [
      { id: "incident.create", label: "Create GitHub issues" },
      { id: "observe.ingest", label: "Ingest Dependabot/CodeQL alerts" },
      { id: "repo.events", label: "Receive repository webhooks" },
    ],
    compatibleModules: ["threat_monitor", "exploit_intel", "watchtower"],
    credentialFields: [
      { key: "token", label: "GitHub token", type: "password", required: true },
      { key: "owner", label: "Owner / org", type: "text", required: true },
      { key: "repo", label: "Repository", type: "text", required: true },
      { key: "webhook_secret", label: "Webhook secret", type: "password" },
    ],
    setupHints: [
      "Token needs repo contents + issues write (and security_events for Dependabot/CodeQL).",
      "After connecting, add a GitHub repo webhook to the inbound URL shown in connector details.",
    ],
  },
  async healthCheck(credentials) {
    if (!credentials.token || !credentials.owner || !credentials.repo) {
      return { ok: false, health: "error", message: "Token, owner, and repo are required." };
    }
    const response = await fetch(`https://api.github.com/repos/${credentials.owner}/${credentials.repo}`, {
      headers: { Authorization: `Bearer ${credentials.token}`, Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) return { ok: false, health: "error", message: `GitHub HTTP ${response.status}` };
    return { ok: true, health: "healthy", message: "Repository accessible." };
  },
  verifyWebhook(rawBody, headers, credentials) {
    const secret = credentials.webhook_secret;
    if (!secret) return true;
    const signature = headers.get("x-hub-signature-256");
    if (!signature?.startsWith("sha256=")) return false;
    const expected = `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
    try {
      return timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
    } catch {
      return false;
    }
  },
  async handleInbound(rawBody, headers) {
    const event = headers.get("x-github-event") || "";
    const payload = JSON.parse(rawBody);
    return githubItems(event, payload);
  },
  async createIncident(payload, credentials) {
    const response = await fetch(`https://api.github.com/repos/${credentials.owner}/${credentials.repo}/issues`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${credentials.token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ title: payload.title, body: payload.body, labels: payload.labels || ["security"] }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, error: data?.message || `GitHub HTTP ${response.status}` };
    return { ok: true, externalId: String(data.number), url: data.html_url };
  },
};

export const gitlabAdapter: ConnectorAdapter = {
  manifest: {
    id: "gitlab",
    name: "GitLab",
    tagline: "Issues and security vulnerability webhooks",
    description: "Connect GitLab to create issues and ingest vulnerability events.",
    category: "developer",
      icon: "Code",
    publisher: "ChainRivals",
    authKind: "api_key",
    scope: "org",
    capabilities: [
      { id: "incident.create", label: "Create GitLab issues" },
      { id: "observe.ingest", label: "Ingest vulnerability webhooks" },
    ],
    compatibleModules: ["threat_monitor", "exploit_intel", "watchtower"],
    credentialFields: [
      { key: "token", label: "Project access token", type: "password", required: true },
      { key: "project_id", label: "Project ID", type: "text", required: true },
      { key: "base_url", label: "GitLab base URL", type: "url", placeholder: "https://gitlab.com" },
      { key: "webhook_token", label: "Webhook secret token", type: "password" },
    ],
    setupHints: [
      "After connecting, add a GitLab project webhook pointing at the inbound URL in connector details.",
      "Match webhook_token to the X-Gitlab-Token header if set.",
    ],
  },
  async healthCheck(credentials) {
    const base = (credentials.base_url || "https://gitlab.com").replace(/\/$/, "");
    if (!credentials.token || !credentials.project_id) {
      return { ok: false, health: "error", message: "Token and project ID required." };
    }
    const response = await fetch(`${base}/api/v4/projects/${encodeURIComponent(credentials.project_id)}`, {
      headers: { "PRIVATE-TOKEN": credentials.token },
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) return { ok: false, health: "error", message: `GitLab HTTP ${response.status}` };
    return { ok: true, health: "healthy", message: "Project accessible." };
  },
  verifyWebhook(_raw, headers, credentials) {
    if (!credentials.webhook_token) return true;
    return secretEquals(headers.get("x-gitlab-token"), credentials.webhook_token);
  },
  async handleInbound(rawBody) {
    const payload = JSON.parse(rawBody);
    return asEvents("GitLab", [payload.object_attributes || payload]);
  },
  async createIncident(payload, credentials) {
    const base = (credentials.base_url || "https://gitlab.com").replace(/\/$/, "");
    const response = await fetch(`${base}/api/v4/projects/${encodeURIComponent(credentials.project_id)}/issues`, {
      method: "POST",
      headers: {
        "PRIVATE-TOKEN": credentials.token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ title: payload.title, description: payload.body, labels: (payload.labels || ["security"]).join(",") }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, error: data?.message || `GitLab HTTP ${response.status}` };
    return { ok: true, externalId: String(data.iid), url: data.web_url };
  },
};

/** Coming-soon catalog placeholders (not installable). */
export const comingSoonAdapters: ConnectorAdapter[] = [
  {
    manifest: {
      id: "semgrep",
      name: "Semgrep",
      tagline: "SAST findings ingestion",
      description: "Ingest Semgrep findings into ChainRivals correlation. Coming soon.",
      category: "developer",
      icon: "Code",
      publisher: "ChainRivals",
      authKind: "api_key",
      scope: "org",
      comingSoon: true,
      capabilities: [{ id: "observe.ingest", label: "Ingest SAST findings" }],
      compatibleModules: ["threat_monitor", "exploit_intel", "watchtower"],
    },
    async healthCheck() {
      return { ok: false, health: "unknown", message: "Coming soon." };
    },
  },
  {
    manifest: {
      id: "snyk",
      name: "Snyk",
      tagline: "Dependency vulnerability alerts",
      description: "Ingest Snyk vulnerability alerts. Coming soon.",
      category: "developer",
      icon: "Package",
      publisher: "ChainRivals",
      authKind: "api_key",
      scope: "org",
      comingSoon: true,
      capabilities: [{ id: "observe.ingest", label: "Ingest dependency alerts" }],
      compatibleModules: ["threat_monitor", "exploit_intel"],
    },
    async healthCheck() {
      return { ok: false, health: "unknown", message: "Coming soon." };
    },
  },
  {
    manifest: {
      id: "new_relic",
      name: "New Relic",
      tagline: "APM and alert webhooks",
      description: "Ingest New Relic alerts. Coming soon.",
      category: "observability",
      icon: "Gauge",
      publisher: "ChainRivals",
      authKind: "api_key",
      scope: "org",
      comingSoon: true,
      capabilities: [{ id: "observe.ingest", label: "Ingest APM alerts" }],
      compatibleModules: ["threat_monitor", "watchtower"],
    },
    async healthCheck() {
      return { ok: false, health: "unknown", message: "Coming soon." };
    },
  },
];
