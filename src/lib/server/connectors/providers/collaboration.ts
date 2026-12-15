import type { ConnectorAdapter, IncidentPayload, NotifyPayload } from "../types";

function formatPlain(payload: NotifyPayload): string {
  return `${payload.title}\n${payload.body}${payload.url ? `\n${payload.url}` : ""}`;
}

/** True when `raw` is an https URL on one of `hosts` (exact host or a subdomain of it). */
export function isHttpsHost(raw: string | undefined, hosts: string[]): boolean {
  try {
    const url = new URL(String(raw || ""));
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && hosts.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

/** Slack mrkdwn needs &, < and > escaped (https://api.slack.com/reference/surfaces/formatting#escaping). */
export function slackEscape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Split text into pieces of at most `max` characters, preferring line breaks. */
export function chunkText(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n", max);
    if (cut < max / 2) cut = max;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, "");
  }
  if (rest.length || !out.length) out.push(rest);
  return out;
}

async function postJson(url: string, body: unknown, name: string): Promise<{ ok: boolean; error?: string }> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12_000),
    });
  } catch (error) {
    return { ok: false, error: `${name} unreachable: ${(error as Error)?.message || "network error"}` };
  }
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    return { ok: false, error: `${name} HTTP ${response.status}${text ? `: ${text.slice(0, 200)}` : ""}` };
  }
  return { ok: true };
}

const SLACK_HOSTS = ["hooks.slack.com", "hooks.slack-gov.com"];

/** Slack message: escaped mrkdwn, split into sections (Slack caps a section at 3,000 characters). */
export function slackMessage(payload: NotifyPayload) {
  const body = slackEscape(payload.body || "");
  const sections = chunkText(body, 2900).slice(0, 45);
  return {
    // Fallback text for notifications and clients that don't render blocks (limit 40,000).
    text: formatPlain(payload).slice(0, 39_000),
    blocks: [
      { type: "header", text: { type: "plain_text", text: payload.title.slice(0, 150) || "ChainRivals alert", emoji: false } },
      ...sections.filter((t) => t.trim()).map((t) => ({ type: "section", text: { type: "mrkdwn", text: t } })),
      ...(payload.url && /^https?:\/\//.test(payload.url)
        ? [{ type: "section", text: { type: "mrkdwn", text: `<${payload.url.replace(/[<>|]/g, "")}|Open in ChainRivals>` } }]
        : []),
    ],
  };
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
    return isHttpsHost(credentials.webhook_url, SLACK_HOSTS) && /\/services\//.test(credentials.webhook_url || "")
      ? null
      : "Provide a Slack incoming webhook URL (https://hooks.slack.com/services/…).";
  },
  async healthCheck(credentials) {
    if (!isHttpsHost(credentials.webhook_url, SLACK_HOSTS)) {
      return { ok: false, health: "error", message: "Valid Slack incoming webhook URL required." };
    }
    return { ok: true, health: "healthy", message: "Slack webhook URL configured. Use Test to post a message." };
  },
  async notify(payload, credentials, config) {
    const url = credentials.webhook_url || String(config.webhook_url || "");
    if (!url) return { ok: false, error: "Slack webhook URL is missing." };
    if (!isHttpsHost(url, SLACK_HOSTS)) return { ok: false, error: "Not a Slack webhook URL." };
    return postJson(url, slackMessage(payload), "Slack");
  },
};

const TEAMS_WORKFLOW_HOSTS = ["logic.azure.com", "powerplatform.com", "powerautomate.com"];
const TEAMS_RETIRED_HOSTS = ["webhook.office.com", "outlook.office.com", "outlook.office365.com"];

/**
 * Teams via a Workflows webhook ("When a Teams webhook request is received" → post card).
 * Microsoft switched off the old Office 365 connector webhooks in May 2026; Workflows accepts
 * Adaptive Cards, so that is what we send.
 */
export function teamsMessage(payload: NotifyPayload) {
  const color = payload.severity === "critical" || payload.severity === "high" ? "Attention" : payload.severity === "medium" ? "Warning" : "Default";
  return {
    type: "message",
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        contentUrl: null,
        content: {
          $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
          type: "AdaptiveCard",
          version: "1.4",
          msteams: { width: "Full" },
          body: [
            { type: "TextBlock", text: payload.title, weight: "Bolder", size: "Medium", wrap: true, color },
            ...chunkText(payload.body || "", 4000)
              .slice(0, 6)
              .map((t) => ({ type: "TextBlock", text: t, wrap: true })),
          ],
          ...(payload.url && /^https:\/\//.test(payload.url) ? { actions: [{ type: "Action.OpenUrl", title: "Open in ChainRivals", url: payload.url }] } : {}),
        },
      },
    ],
  };
}

export const teamsAdapter: ConnectorAdapter = {
  manifest: {
    id: "microsoft_teams",
    name: "Microsoft Teams",
    tagline: "Notify Teams channels through a Workflows webhook",
    description:
      "Post alerts to a Teams channel as Adaptive Cards through a Workflows webhook. In Teams: channel ⋯ → Workflows → “Send webhook alerts to a channel”, then paste the URL it gives you.",
    category: "collaboration",
    icon: "Users",
    publisher: "ChainRivals",
    authKind: "webhook_url",
    scope: "org",
    featured: true,
    capabilities: [{ id: "notify.channel", label: "Post channel notifications" }],
    compatibleModules: ["threat_monitor", "investigator"],
    credentialFields: [{ key: "webhook_url", label: "Teams Workflows webhook URL", type: "url", required: true }],
    docsUrl: "https://support.microsoft.com/en-us/office/create-incoming-webhooks-with-workflows-for-microsoft-teams-8ae491c7-0394-4861-ba59-055e33f75498",
    setupHints: [
      "Old Office 365 connector URLs (…webhook.office.com) stopped working in May 2026. Create a Workflows webhook instead.",
    ],
  },
  validateConfig(_c, credentials) {
    if (isHttpsHost(credentials.webhook_url, TEAMS_RETIRED_HOSTS)) {
      return "That is an Office 365 connector URL, which Microsoft retired in May 2026. In Teams use Workflows → “Send webhook alerts to a channel” and paste the new URL.";
    }
    return isHttpsHost(credentials.webhook_url, TEAMS_WORKFLOW_HOSTS) ? null : "Provide a Teams Workflows webhook URL (https://…logic.azure.com/… or …powerplatform.com/…).";
  },
  async healthCheck(credentials) {
    if (isHttpsHost(credentials.webhook_url, TEAMS_RETIRED_HOSTS)) {
      return { ok: false, health: "error", message: "Office 365 connector webhooks were retired in May 2026. Recreate it with Teams Workflows." };
    }
    return isHttpsHost(credentials.webhook_url, TEAMS_WORKFLOW_HOSTS)
      ? { ok: true, health: "healthy", message: "Teams Workflows webhook configured. Use Test to post a card." }
      : { ok: false, health: "error", message: "Teams Workflows webhook URL required." };
  },
  async notify(payload, credentials, config) {
    const url = credentials.webhook_url || String(config.webhook_url || "");
    if (!url) return { ok: false, error: "Teams webhook URL is missing." };
    if (isHttpsHost(url, TEAMS_RETIRED_HOSTS)) return { ok: false, error: "Office 365 connector webhooks were retired in May 2026. Recreate it with Teams Workflows." };
    return postJson(url, teamsMessage(payload), "Teams");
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
    return isHttpsHost(credentials.webhook_url, ["discord.com", "discordapp.com"]) && /\/api\/webhooks\//.test(credentials.webhook_url || "")
      ? null
      : "Provide a Discord webhook URL (https://discord.com/api/webhooks/…).";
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
        allowed_mentions: { parse: [] }, // never ping @everyone from alert text
        embeds: [
          {
            title: payload.title.slice(0, 256),
            description: payload.body.slice(0, 4000),
            ...(payload.url && /^https?:\/\//.test(payload.url) ? { url: payload.url } : {}),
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
    if (!credentials.routing_key) return { ok: false, error: "PagerDuty routing key is missing." };
    // Events API v2 severities: critical | error | warning | info.
    const severity = payload.severity === "critical" ? "critical" : payload.severity === "high" ? "error" : payload.severity === "medium" ? "warning" : "info";
    let response: Response;
    try {
      response = await fetch("https://events.pagerduty.com/v2/enqueue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          routing_key: credentials.routing_key,
          event_action: "trigger",
          payload: {
            summary: payload.title.slice(0, 1024),
            severity,
            source: "chainrivals",
            custom_details: { body: payload.body, url: payload.url },
          },
          ...(payload.url && /^https?:\/\//.test(payload.url) ? { links: [{ href: payload.url, text: "Open in ChainRivals" }] } : {}),
        }),
        signal: AbortSignal.timeout(12_000),
      });
    } catch (error) {
      return { ok: false, error: `PagerDuty unreachable: ${(error as Error)?.message}` };
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, error: [data?.message, ...(Array.isArray(data?.errors) ? data.errors : [])].filter(Boolean).join(": ") || `PagerDuty HTTP ${response.status}` };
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
        body: JSON.stringify({ query: "query Check($id: String!) { viewer { id } team(id: $id) { id name } }", variables: { id: credentials.team_id } }),
        signal: AbortSignal.timeout(12_000),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.errors?.length) {
        return { ok: false, health: "error", message: data.errors?.[0]?.message || `Linear HTTP ${response.status}` };
      }
      if (!data.data?.team?.id) return { ok: false, health: "error", message: "Linear key works, but that team ID was not found." };
      return { ok: true, health: "healthy", message: `Linear team “${data.data.team.name}” reachable.` };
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
    const data = await response.json().catch(() => ({}));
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

/** Atlassian Document Format: one paragraph per line (text nodes may not be empty). */
export function jiraDoc(text: string) {
  const paragraphs = String(text)
    .split(/\n{2,}/)
    .map((block) => block.split("\n").filter((line) => line.length > 0))
    .filter((lines) => lines.length > 0)
    .map((lines) => ({
      type: "paragraph",
      content: lines.flatMap((line, i) => (i === 0 ? [{ type: "text", text: line }] : [{ type: "hardBreak" }, { type: "text", text: line }])),
    }));
  return { type: "doc", version: 1, content: paragraphs.length ? paragraphs : [{ type: "paragraph", content: [{ type: "text", text: "(no details)" }] }] };
}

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
      { key: "issue_type", label: "Issue type (optional)", type: "text", placeholder: "Task" },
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
      if (!response.ok) {
        return { ok: false, health: "error", message: response.status === 401 ? "Jira rejected the email/API token." : response.status === 404 ? "Jira project not found (check the project key and that this account can see it)." : `Jira HTTP ${response.status}` };
      }
      const project = await response.json().catch(() => ({}));
      const wanted = (credentials.issue_type || "Task").toLowerCase();
      const types: string[] = (project.issueTypes || []).map((t: any) => String(t.name));
      if (types.length && !types.some((t) => t.toLowerCase() === wanted)) {
        return { ok: false, health: "degraded", message: `Project ${credentials.project_key} has no “${credentials.issue_type || "Task"}” issue type. Available: ${types.join(", ")}.` };
      }
      return { ok: true, health: "healthy", message: `Jira project ${credentials.project_key} reachable.` };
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
          description: jiraDoc(payload.body || payload.title),
          issuetype: { name: credentials.issue_type?.trim() || "Task" },
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const fieldErrors = Object.entries(data?.errors || {}).map(([k, v]) => `${k}: ${v}`);
      return { ok: false, error: [...(data?.errorMessages || []), ...fieldErrors].join("; ") || `Jira HTTP ${response.status}` };
    }
    return {
      ok: true,
      externalId: data.key || data.id,
      url: `${credentials.base_url.replace(/\/$/, "")}/browse/${data.key}`,
    };
  },
};

/** Accept a page ID with or without dashes, or a pasted Notion page link. */
export function notionPageId(raw: string | undefined): string | null {
  const hex = String(raw || "").replace(/-/g, "").match(/[0-9a-f]{32}(?=[^0-9a-f]*$)/i)?.[0];
  return hex ? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`.toLowerCase() : null;
}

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
    const pageId = notionPageId(credentials.parent_page_id);
    if (!pageId) return { ok: false, health: "error", message: "Parent page ID not recognised. Paste the page link or its 32-character ID." };
    try {
      const response = await fetch(`https://api.notion.com/v1/pages/${pageId}`, {
        headers: {
          Authorization: `Bearer ${credentials.api_key}`,
          "Notion-Version": "2022-06-28",
        },
        signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        return {
          ok: false,
          health: "error",
          message: response.status === 404 ? "Page not found: share the parent page with your Notion integration (⋯ → Connections)." : data?.message || `Notion HTTP ${response.status}`,
        };
      }
      return { ok: true, health: "healthy", message: "Notion parent page reachable." };
    } catch (error: any) {
      return { ok: false, health: "error", message: error?.message || "Notion health check failed." };
    }
  },
  async notify(payload, credentials) {
    const pageId = notionPageId(credentials.parent_page_id);
    if (!pageId) return { ok: false, error: "Notion parent page ID not recognised." };
    const response = await fetch("https://api.notion.com/v1/pages", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${credentials.api_key}`,
        "Notion-Version": "2022-06-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        parent: { page_id: pageId },
        properties: { title: { title: [{ text: { content: payload.title.slice(0, 2000) } }] } },
        // Notion: at most 2,000 characters per text object and 100 blocks per request.
        children: [
          ...chunkText(payload.body || "", 2000)
            .filter((t) => t.trim())
            .slice(0, 99)
            .map((t) => ({ object: "block", type: "paragraph", paragraph: { rich_text: [{ type: "text", text: { content: t } }] } })),
          ...(payload.url && /^https?:\/\//.test(payload.url)
            ? [{ object: "block", type: "paragraph", paragraph: { rich_text: [{ type: "text", text: { content: "Open in ChainRivals", link: { url: payload.url } } }] } }]
            : []),
        ].slice(0, 100),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, error: data?.message || `Notion HTTP ${response.status}` };
    return { ok: true, externalId: data.id };
  },
};
