import { afterEach, describe, expect, it, vi } from "vitest";
import {
  chunkText,
  discordAdapter,
  jiraAdapter,
  jiraDoc,
  linearAdapter,
  notionAdapter,
  notionPageId,
  pagerDutyAdapter,
  slackAdapter,
  slackMessage,
  teamsAdapter,
  teamsMessage,
} from "./collaboration";
import { alertmanagerAdapter, datadogAdapter, githubAdapter, gitlabAdapter, sentryAdapter } from "./observability";
import { stripeAdapter } from "./stripe";

afterEach(() => vi.unstubAllGlobals());

function capture(response: unknown = {}, status = 200) {
  const calls: Array<{ url: string; init: RequestInit; body: any }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url: String(url), init, body: init.body ? JSON.parse(String(init.body)) : undefined });
      return new Response(typeof response === "string" ? response : JSON.stringify(response), { status });
    }),
  );
  return calls;
}

const alert = { title: "Funds reached Binance — Vault <drain> & co", body: "6 ETH → Binance (tx 0xabc)\n0.1 ETH → Tornado", severity: "critical" as const, url: "https://app.chainrivals.io/investigator/cases/1" };

describe("Slack", () => {
  it("accepts only real Slack webhook URLs", () => {
    expect(slackAdapter.validateConfig!({}, { webhook_url: "https://hooks.slack.com/services/T0/B0/X" })).toBeNull();
    expect(slackAdapter.validateConfig!({}, { webhook_url: "https://evil.example/?hooks.slack.com/services/" })).toMatch(/Slack/);
    expect(slackAdapter.validateConfig!({}, { webhook_url: "http://hooks.slack.com/services/T0" })).toMatch(/Slack/);
  });

  it("escapes mrkdwn and keeps every section under Slack's 3,000-character limit", async () => {
    const msg = slackMessage({ ...alert, body: `${"x".repeat(7000)}\n<script>` });
    const sections = msg.blocks.filter((b: any) => b.type === "section");
    expect(sections.every((b: any) => b.text.text.length <= 3000)).toBe(true);
    expect(JSON.stringify(msg)).toContain("&lt;script&gt;");
    expect(msg.blocks[0]).toMatchObject({ type: "header", text: { type: "plain_text" } });
    const calls = capture("ok");
    expect(await slackAdapter.notify!(alert, { webhook_url: "https://hooks.slack.com/services/T0/B0/X" }, {})).toEqual({ ok: true });
    expect(calls[0].body.text).toContain("Vault <drain>"); // plain fallback text is not mrkdwn
  });

  it("reports Slack's own error text", async () => {
    capture("invalid_blocks", 400);
    const r = await slackAdapter.notify!(alert, { webhook_url: "https://hooks.slack.com/services/T0/B0/X" }, {});
    expect(r).toEqual({ ok: false, error: "Slack HTTP 400: invalid_blocks" });
  });
});

describe("Microsoft Teams", () => {
  it("sends an Adaptive Card that Workflows webhooks accept", async () => {
    const calls = capture("", 202);
    const r = await teamsAdapter.notify!(alert, { webhook_url: "https://prod-12.westeurope.logic.azure.com:443/workflows/abc/triggers/manual/paths/invoke?sig=x" }, {});
    expect(r.ok).toBe(true);
    const att = calls[0].body.attachments[0];
    expect(calls[0].body.type).toBe("message");
    expect(att.contentType).toBe("application/vnd.microsoft.card.adaptive");
    expect(att.content).toMatchObject({ type: "AdaptiveCard", version: "1.4" });
    expect(att.content.actions[0]).toMatchObject({ type: "Action.OpenUrl", url: alert.url });
  });

  it("explains that retired Office 365 connector URLs must be recreated", async () => {
    const old = { webhook_url: "https://contoso.webhook.office.com/webhookb2/abc/IncomingWebhook/def" };
    expect(teamsAdapter.validateConfig!({}, old)).toMatch(/retired in May 2026/);
    expect((await teamsAdapter.healthCheck(old, {})).ok).toBe(false);
    expect(teamsAdapter.validateConfig!({}, { webhook_url: "https://default123.environment.api.powerplatform.com/powerautomate/automations/direct/workflows/x" })).toBeNull();
    expect(teamsMessage({ title: "t", body: "" }).attachments[0].content.body).toHaveLength(2);
  });
});

describe("Discord and PagerDuty", () => {
  it("Discord: real webhook hosts only, and alerts never ping @everyone", async () => {
    expect(discordAdapter.validateConfig!({}, { webhook_url: "https://discord.com/api/webhooks/1/abc" })).toBeNull();
    expect(discordAdapter.validateConfig!({}, { webhook_url: "https://x.example/discord.com/api/webhooks/1" })).toMatch(/Discord/);
    const calls = capture("", 204);
    await discordAdapter.notify!({ ...alert, body: "@everyone drained" }, { webhook_url: "https://discord.com/api/webhooks/1/abc" }, {});
    expect(calls[0].body.allowed_mentions).toEqual({ parse: [] });
  });

  it("PagerDuty: Events v2 severities and a link back", async () => {
    const calls = capture({ status: "success", dedup_key: "k1" }, 202);
    const r = await pagerDutyAdapter.notify!({ ...alert, severity: "medium" }, { routing_key: "R" }, {});
    expect(r).toEqual({ ok: true, externalId: "k1" });
    expect(calls[0].body.payload.severity).toBe("warning");
    expect(calls[0].body.links[0].href).toBe(alert.url);
    capture({ status: "invalid event", message: "Event object is invalid", errors: ["Length of 'routing_key' is incorrect"] }, 400);
    expect((await pagerDutyAdapter.notify!(alert, { routing_key: "R" }, {})).error).toMatch(/routing_key/);
  });
});

describe("Linear, Jira and Notion", () => {
  it("Linear health check confirms the team exists", async () => {
    capture({ data: { viewer: { id: "u" }, team: null } });
    expect((await linearAdapter.healthCheck({ api_key: "lin_api_x", team_id: "T" }, {})).message).toMatch(/team ID was not found/);
    const calls = capture({ data: { viewer: { id: "u" }, team: { id: "T", name: "Security" } } });
    expect((await linearAdapter.healthCheck({ api_key: "lin_api_x", team_id: "T" }, {})).ok).toBe(true);
    expect((calls[0].init.headers as any).Authorization).toBe("lin_api_x"); // personal keys are sent without "Bearer"
  });

  it("Jira: valid ADF (no empty text nodes), configurable issue type, readable field errors", async () => {
    expect(jiraDoc("a\nb\n\nc")).toEqual({
      type: "doc",
      version: 1,
      content: [
        { type: "paragraph", content: [{ type: "text", text: "a" }, { type: "hardBreak" }, { type: "text", text: "b" }] },
        { type: "paragraph", content: [{ type: "text", text: "c" }] },
      ],
    });
    expect(JSON.stringify(jiraDoc(""))).not.toContain('"text":""');
    const creds = { base_url: "https://acme.atlassian.net/", email: "a@b.c", api_token: "t", project_key: "SEC", issue_type: "Bug" };
    const calls = capture({ key: "SEC-9", id: "1" }, 201);
    expect(await jiraAdapter.createIncident!({ title: "t", body: "b", severity: "high" }, creds, {})).toMatchObject({ ok: true, url: "https://acme.atlassian.net/browse/SEC-9" });
    expect(calls[0].body.fields.issuetype).toEqual({ name: "Bug" });
    capture({ errorMessages: [], errors: { issuetype: "Specify a valid issue type" } }, 400);
    expect((await jiraAdapter.createIncident!({ title: "t", body: "b" }, creds, {})).error).toBe("issuetype: Specify a valid issue type");
    capture({ issueTypes: [{ name: "Story" }, { name: "Bug" }] });
    expect((await jiraAdapter.healthCheck({ ...creds, issue_type: "Task" }, {})).message).toMatch(/no “Task” issue type/);
  });

  it("Notion: accepts a pasted page link and splits long bodies into 2,000-character blocks", async () => {
    expect(notionPageId("https://www.notion.so/acme/Incident-log-1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d")).toBe("1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d");
    expect(notionPageId("1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d")).toBe("1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d");
    expect(notionPageId("nope")).toBeNull();
    const calls = capture({ id: "p1" });
    await notionAdapter.notify!({ ...alert, body: "y".repeat(4500) }, { api_key: "secret_x", parent_page_id: "https://www.notion.so/1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d" }, {});
    const blocks = calls[0].body.children;
    expect(calls[0].body.parent.page_id).toBe("1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d");
    expect(blocks.every((b: any) => b.paragraph.rich_text[0].text.content.length <= 2000)).toBe(true);
    expect(blocks.length).toBe(4); // 3 text chunks + link
  });

  it("chunkText prefers line breaks", () => {
    expect(chunkText("aaaa\nbbbb\ncccc", 10)).toEqual(["aaaa\nbbbb", "cccc"]);
  });
});

describe("incoming alert webhooks", () => {
  const h = (o: Record<string, string>) => new Headers(o);

  it("Alertmanager: severity from labels, names from alertname, resolved alerts don't reopen", async () => {
    const payload = {
      version: "4",
      status: "firing",
      commonLabels: { service: "rpc" },
      alerts: [
        { status: "firing", labels: { alertname: "RPCDown", severity: "warning" }, annotations: { summary: "RPC down", description: "node-1 unreachable" }, startsAt: "2026-12-15T08:00:00Z", fingerprint: "f1" },
        { status: "resolved", labels: { alertname: "RPCDown", severity: "critical" }, annotations: {}, startsAt: "2026-12-15T07:00:00Z", endsAt: "2026-12-15T07:30:00Z", fingerprint: "f1" },
      ],
    };
    const [firing, resolved] = await alertmanagerAdapter.handleInbound!(JSON.stringify(payload), h({}), {});
    expect(firing).toMatchObject({ severity: "medium", title: "RPCDown", message: "node-1 unreachable" });
    expect(firing.entities.service).toBe("rpc");
    expect(resolved).toMatchObject({ severity: "info", title: "Resolved: RPCDown" });
    expect(resolved.idempotencyKey).not.toBe(firing.idempotencyKey);
    expect(alertmanagerAdapter.verifyWebhook!("", h({ authorization: "Bearer s3cret" }), { bearer_token: "s3cret" })).toBe(true);
    expect(alertmanagerAdapter.verifyWebhook!("", h({ authorization: "Bearer nope" }), { bearer_token: "s3cret" })).toBe(false);
  });

  it("Datadog: reads the default webhook body and alert type", async () => {
    const [e] = await datadogAdapter.handleInbound!(JSON.stringify({ id: "123", title: "[Triggered] High error rate", body: "Errors > 5%", alert_type: "error", date: "1765785600000" }), h({}), {});
    expect(e).toMatchObject({ severity: "high", title: "[Triggered] High error rate", message: "Errors > 5%", occurredAt: "2025-12-15T08:00:00.000Z" });
    expect(datadogAdapter.verifyWebhook!("", h({ authorization: "Bearer k" }), { webhook_secret: "k" })).toBe(true);
  });

  it("GitHub: ignores pings and ordinary events, maps security alerts", async () => {
    expect(await githubAdapter.handleInbound!(JSON.stringify({ zen: "hi", hook_id: 1 }), h({ "x-github-event": "ping" }), {})).toEqual([]);
    expect(await githubAdapter.handleInbound!(JSON.stringify({ ref: "refs/heads/main" }), h({ "x-github-event": "push" }), {})).toEqual([]);
    const [e] = await githubAdapter.handleInbound!(
      JSON.stringify({ action: "created", repository: { full_name: "acme/vault" }, alert: { number: 7, html_url: "https://github.com/acme/vault/security/dependabot/7", security_advisory: { summary: "Prototype pollution in lodash", severity: "critical" }, dependency: { package: { name: "lodash" } } } }),
      h({ "x-github-event": "dependabot_alert" }),
      {},
    );
    expect(e).toMatchObject({ severity: "critical", title: "Prototype pollution in lodash", source: "GitHub Dependabot" });
    expect(e.entities.repo).toBe("acme/vault");
    expect(await githubAdapter.handleInbound!(JSON.stringify({ action: "fixed", alert: { number: 7 } }), h({ "x-github-event": "code_scanning_alert" }), {})).toEqual([]);
  });

  it("Sentry ignores installation pings; GitLab compares its token safely", async () => {
    expect(await sentryAdapter.handleInbound!(JSON.stringify({ action: "created" }), h({ "sentry-hook-resource": "installation" }), {})).toEqual([]);
    const [e] = await sentryAdapter.handleInbound!(JSON.stringify({ action: "triggered", data: { event: { event_id: "ev1", title: "TypeError: x", level: "error", culprit: "app/x.ts" } } }), h({ "sentry-hook-resource": "event_alert" }), {});
    expect(e).toMatchObject({ severity: "high", title: "TypeError: x" });
    expect(gitlabAdapter.verifyWebhook!("", h({ "x-gitlab-token": "abc" }), { webhook_token: "abc" })).toBe(true);
    expect(gitlabAdapter.verifyWebhook!("", h({ "x-gitlab-token": "abd" }), { webhook_token: "abc" })).toBe(false);
  });
});

describe("Stripe", () => {
  const creds = { secret_key: "rk_live_abc", price_id: "price_123", webhook_secret: "whsec_x" };
  it("accepts restricted keys and checks the price, not just the key", async () => {
    expect(stripeAdapter.validateConfig!({}, creds)).toBeNull();
    expect(stripeAdapter.validateConfig!({}, { ...creds, secret_key: "pk_live_abc" })).toMatch(/secret key/);
    const calls = capture({ id: "price_123", active: true, livemode: true, recurring: { interval: "month" } });
    expect(await stripeAdapter.healthCheck(creds, {})).toMatchObject({ ok: true, message: expect.stringMatching(/live price price_123 ready \(monthly\)/) });
    expect(calls[0].url).toBe("https://api.stripe.com/v1/prices/price_123");
    capture({ id: "price_123", active: true, livemode: false, recurring: null });
    expect((await stripeAdapter.healthCheck(creds, {})).message).toMatch(/one-time/);
    capture({ error: { message: "No such price: 'price_123'" } }, 404);
    expect((await stripeAdapter.healthCheck(creds, {})).message).toMatch(/Test-mode keys only see test-mode prices/);
  });
});
