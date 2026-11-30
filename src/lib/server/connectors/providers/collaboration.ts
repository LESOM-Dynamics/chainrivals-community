import type { ConnectorAdapter, IncidentPayload, NotifyPayload } from "../types";

function formatPlain(payload: NotifyPayload): string {
  return `${payload.title}\n${payload.body}${payload.url ? `\n${payload.url}` : ""}`;
}

async function postJson(url: string, body: unknown, name: string): Promise<{ ok: boolean; error?: string }> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    return { ok: false, error: `${name} HTTP ${response.status}${text ? `: ${text.slice(0, 200)}` : ""}` };
  }
  return { ok: true };
}

export const slackAdapter: ConnectorAdapter = {
  manifest: {
    id: "slack",
    name: "Slack",
    tagline: "Post security alerts to Slack channels",
    description: "Send Threat Monitor and investigation notifications to a Slack incoming webhook or bot webhook URL.",
    category: "collaboration",
    icon: "MessageSquare",
    publisher: "ChainRivals",
    authKind: "webhook_url",
    scope: "org",
    featured: true,
    capabilities: [{ id: "notify.channel", label: "Post channel notifications" }],
    compatibleModules: ["threat_monitor", "investigator"],
    credentialFields: [{ key: "webhook_url", label: "Incoming webhook URL", type: "url", required: true }],
    docsUrl: "https://api.slack.com/messaging/webhooks",
  },
  validateConfig(_c, credentials) {
    return credentials.webhook_url?.includes("hooks.slack.com") ? null : "Provide a Slack incoming webhook URL.";
  },
  async healthCheck(credentials) {
    if (!credentials.webhook_url?.includes("hooks.slack.com")) {
      return { ok: false, health: "error", message: "Valid Slack incoming webhook URL required." };
    }
    return { ok: true, health: "healthy", message: "Slack webhook URL configured." };
  },
  async notify(payload, credentials, config) {
    const url = credentials.webhook_url || String(config.webhook_url || "");
    if (!url) return { ok: false, error: "Slack webhook URL is missing." };
    return postJson(
      url,
      {
        text: formatPlain(payload),
        blocks: [
          {
            type: "section",
            text: {
              type: "mrkdwn",
              text: `*${payload.title}*\n${payload.body}${payload.url ? `\n<${payload.url}|Open>` : ""}`,
            },
          },
        ],
      },
      "Slack",
    );
  },
};

export const teamsAdapter: ConnectorAdapter = {
  manifest: {
    id: "microsoft_teams",
    name: "Microsoft Teams",
    tagline: "Notify Teams channels via incoming webhook",
    description: "Post Adaptive-style text notifications to a Teams channel webhook.",
    category: "collaboration",
    icon: "Users",
    publisher: "ChainRivals",
    authKind: "webhook_url",
    scope: "org",
    featured: true,
    capabilities: [{ id: "notify.channel", label: "Post channel notifications" }],
    compatibleModules: ["threat_monitor", "investigator"],
    credentialFields: [{ key: "webhook_url", label: "Teams webhook URL", type: "url", required: true }],
  },
  validateConfig(_c, credentials) {
    try {
      const url = new URL(credentials.webhook_url || "");
      if (!url.protocol.startsWith("https")) return "Teams webhook URL must be HTTPS.";
      return null;
    } catch {
      return "Provide a valid Teams incoming webhook URL.";
    }
  },
  async healthCheck(credentials) {
    return credentials.webhook_url
      ? { ok: true, health: "healthy", message: "Teams webhook URL configured." }
      : { ok: false, health: "error", message: "Webhook URL required." };
  },
  async notify(payload, credentials, config) {
    const url = credentials.webhook_url || String(config.webhook_url || "");
    if (!url) return { ok: false, error: "Teams webhook URL is missing." };
    // Office 365 Connector / Workflows message card shape
    return postJson(
      url,
      {
        "@type": "MessageCard",
        "@context": "http://schema.org/extensions",
        summary: payload.title,
        themeColor: payload.severity === "critical" ? "FF0000" : payload.severity === "high" ? "FF8C00" : "0078D7",
        title: payload.title,
        text: `${payload.body}${payload.url ? `\n\n[Open details](${payload.url})` : ""}`,
      },
      "Teams",
    );
  },
};

export const discordAdapter: ConnectorAdapter = {
  manifest: {
    id: "discord",
    name: "Discord",
    tagline: "Post alerts to Discord channels",
    description: "Send security notifications through a Discord webhook.",
    category: "collaboration",
    icon: "MessageCircle",
    publisher: "ChainRivals",
    authKind: "webhook_url",
    scope: "org",
    capabilities: [{ id: "notify.channel", label: "Post channel notifications" }],
    compatibleModules: ["threat_monitor", "investigator"],
    credentialFields: [{ key: "webhook_url", label: "Discord webhook URL", type: "url", required: true }],
  },
  validateConfig(_c, credentials) {
    return credentials.webhook_url?.includes("discord.com/api/webhooks") || credentials.webhook_url?.includes("discordapp.com/api/webhooks")
      ? null
      : "Provide a Discord webhook URL.";
  },
  async healthCheck(credentials) {
    return credentials.webhook_url
      ? { ok: true, health: "healthy", message: "Discord webhook URL configured." }
      : { ok: false, health: "error", message: "Webhook URL required." };
  },
  async notify(payload, credentials, config) {
    const url = credentials.webhook_url || String(config.webhook_url || "");
    if (!url) return { ok: false, error: "Discord webhook URL is missing." };
    return postJson(
      url,
      {
        content: formatPlain(payload).slice(0, 1900),
        embeds: [
          {
            title: payload.title.slice(0, 256),
            description: payload.body.slice(0, 4000),
            url: payload.url,
            color: payload.severity === "critical" ? 0xff0000 : payload.severity === "high" ? 0xff8c00 : 0x5865f2,
          },
        ],
      },
      "Discord",
    );
  },
};

export const pagerDutyAdapter: ConnectorAdapter = {
  manifest: {
    id: "pagerduty",
    name: "PagerDuty",
    tagline: "Page on-call for high-severity threats",
    description: "Trigger PagerDuty incidents via Events API v2 when severity thresholds are met.",
    category: "incident_management",
    icon: "Bell",
    publisher: "ChainRivals",
    authKind: "api_key",
    scope: "org",
    featured: true,
    capabilities: [{ id: "incident.page", label: "Trigger on-call pages" }],
    compatibleModules: ["threat_monitor", "investigator"],
    credentialFields: [{ key: "routing_key", label: "Events API routing key", type: "password", required: true }],
    docsUrl: "https://developer.pagerduty.com/docs/ZG9jOjExMDI5NTgw-events-api-v2-overview",
  },
  async healthCheck(credentials) {
    return credentials.routing_key
      ? { ok: true, health: "healthy", message: "Routing key configured." }
      : { ok: false, health: "error", message: "Routing key required." };
  },
  async notify(payload, credentials) {
    const response = await fetch("https://events.pagerduty.com/v2/enqueue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        routing_key: credentials.routing_key,
        event_action: "trigger",
        payload: {
          summary: payload.title,
          severity: (payload.severity || "warning") === "critical" ? "critical" : "error",
          source: "chainrivals",
          custom_details: { body: payload.body, url: payload.url },
        },
      }),
      signal: AbortSignal.timeout(12_000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, error: data?.message || `PagerDuty HTTP ${response.status}` };
    return { ok: true, externalId: data.dedup_key };
  },
  async createIncident(payload, credentials) {
    return this.notify!(
      { title: payload.title, body: payload.body, severity: payload.severity },
      credentials,
      {},
    );
  },
};

export const linearAdapter: ConnectorAdapter = {
  manifest: {
    id: "linear",
    name: "Linear",
    tagline: "Create security investigation issues",
    description: "Open Linear issues from Threat Monitor investigations. Provide a personal API key and team ID.",
    category: "incident_management",
    icon: "Kanban",
    publisher: "ChainRivals",
    authKind: "api_key",
    scope: "org",
    featured: true,
    capabilities: [{ id: "incident.create", label: "Create issues" }],
    compatibleModules: ["threat_monitor", "investigator"],
    credentialFields: [
      { key: "api_key", label: "Linear API key", type: "password", required: true },
      { key: "team_id", label: "Team ID", type: "text", required: true },
    ],
  },
  async healthCheck(credentials) {
    if (!credentials.api_key || !credentials.team_id) {
      return { ok: false, health: "error", message: "API key and team ID required." };
    }
    try {
      const response = await fetch("https://api.linear.app/graphql", {
        method: "POST",
        headers: { Authorization: credentials.api_key, "Content-Type": "application/json" },
        body: JSON.stringify({ query: "{ viewer { id } }" }),
        signal: AbortSignal.timeout(12_000),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.errors?.length) {
        return { ok: false, health: "error", message: data.errors?.[0]?.message || `Linear HTTP ${response.status}` };
      }
      return { ok: true, health: "healthy", message: "Linear API reachable." };
    } catch (error: any) {
      return { ok: false, health: "error", message: error?.message || "Linear health check failed." };
    }
  },
  async createIncident(payload: IncidentPayload, credentials) {
    const response = await fetch("https://api.linear.app/graphql", {
      method: "POST",
      headers: { Authorization: credentials.api_key, "Content-Type": "application/json" },
      body: JSON.stringify({
        query: `mutation IssueCreate($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id url } } }`,
        variables: {
          input: {
            teamId: credentials.team_id,
            title: payload.title,
            description: payload.body,
          },
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await response.json();
    if (!response.ok || data.errors?.length) {
      return { ok: false, error: data.errors?.[0]?.message || `Linear HTTP ${response.status}` };
    }
    return {
      ok: Boolean(data.data?.issueCreate?.success),
      externalId: data.data?.issueCreate?.issue?.id,
      url: data.data?.issueCreate?.issue?.url,
    };
  },
};

export const jiraAdapter: ConnectorAdapter = {
  manifest: {
    id: "jira",
    name: "Jira",
    tagline: "Create Jira security tickets",
    description: "Open Jira issues for investigations. Requires Cloud site, email, API token, and project key.",
    category: "incident_management",
    icon: "Ticket",
    publisher: "ChainRivals",
    authKind: "api_key",
    scope: "org",
    featured: true,
    capabilities: [{ id: "incident.create", label: "Create issues" }],
    compatibleModules: ["threat_monitor", "investigator"],
    credentialFields: [
      { key: "base_url", label: "Jira site URL", type: "url", required: true, placeholder: "https://your-domain.atlassian.net" },
      { key: "email", label: "Atlassian account email", type: "text", required: true },
      { key: "api_token", label: "API token", type: "password", required: true },
      { key: "project_key", label: "Project key", type: "text", required: true, placeholder: "SEC" },
    ],
  },
  async healthCheck(credentials) {
    if (!credentials.base_url || !credentials.email || !credentials.api_token || !credentials.project_key) {
      return { ok: false, health: "error", message: "All Jira fields are required." };
    }
    try {
      const auth = Buffer.from(`${credentials.email}:${credentials.api_token}`).toString("base64");
      const response = await fetch(
        `${credentials.base_url.replace(/\/$/, "")}/rest/api/3/project/${encodeURIComponent(credentials.project_key)}`,
        {
          headers: { Authorization: `Basic ${auth}`, Accept: "application/json" },
          signal: AbortSignal.timeout(12_000),
        },
      );
      if (!response.ok) return { ok: false, health: "error", message: `Jira HTTP ${response.status}` };
      return { ok: true, health: "healthy", message: "Jira project reachable." };
    } catch (error: any) {
      return { ok: false, health: "error", message: error?.message || "Jira health check failed." };
    }
  },
  async createIncident(payload, credentials) {
    const auth = Buffer.from(`${credentials.email}:${credentials.api_token}`).toString("base64");
    const response = await fetch(`${credentials.base_url.replace(/\/$/, "")}/rest/api/3/issue`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        fields: {
          project: { key: credentials.project_key },
          summary: payload.title,
          description: {
            type: "doc",
            version: 1,
            content: [{ type: "paragraph", content: [{ type: "text", text: payload.body }] }],
          },
          issuetype: { name: "Task" },
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, error: data?.errorMessages?.[0] || `Jira HTTP ${response.status}` };
    return {
      ok: true,
      externalId: data.key || data.id,
      url: `${credentials.base_url.replace(/\/$/, "")}/browse/${data.key}`,
    };
  },
};

export const notionAdapter: ConnectorAdapter = {
  manifest: {
    id: "notion",
    name: "Notion",
    tagline: "Publish investigation summaries to Notion",
    description: "Create Notion pages for post-incident writeups. Provide an integration token and parent page ID.",
    category: "collaboration",
    icon: "BookOpen",
    publisher: "ChainRivals",
    authKind: "api_key",
    scope: "org",
    capabilities: [{ id: "docs.publish", label: "Publish documentation pages" }],
    compatibleModules: ["threat_monitor", "investigator"],
    credentialFields: [
      { key: "api_key", label: "Notion integration token", type: "password", required: true },
      { key: "parent_page_id", label: "Parent page ID", type: "text", required: true },
    ],
  },
  async healthCheck(credentials) {
    if (!credentials.api_key || !credentials.parent_page_id) {
      return { ok: false, health: "error", message: "Token and parent page ID required." };
    }
    try {
      const response = await fetch(`https://api.notion.com/v1/pages/${credentials.parent_page_id}`, {
        headers: {
          Authorization: `Bearer ${credentials.api_key}`,
          "Notion-Version": "2022-06-28",
        },
        signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        return { ok: false, health: "error", message: data?.message || `Notion HTTP ${response.status}` };
      }
      return { ok: true, health: "healthy", message: "Notion parent page reachable." };
    } catch (error: any) {
      return { ok: false, health: "error", message: error?.message || "Notion health check failed." };
    }
  },
  async notify(payload, credentials) {
    const response = await fetch("https://api.notion.com/v1/pages", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${credentials.api_key}`,
        "Notion-Version": "2022-06-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        parent: { page_id: credentials.parent_page_id },
        properties: { title: { title: [{ text: { content: payload.title } }] } },
        children: [
          {
            object: "block",
            type: "paragraph",
            paragraph: { rich_text: [{ type: "text", text: { content: payload.body.slice(0, 1900) } }] },
          },
        ],
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, error: data?.message || `Notion HTTP ${response.status}` };
    return { ok: true, externalId: data.id };
  },
};
