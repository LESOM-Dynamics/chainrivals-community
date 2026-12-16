import type { ConnectorAdapter, ConnectorManifest } from "./types";
import { stripeAdapter } from "./providers/stripe";
import { supabaseAdapter } from "./providers/supabase";
import { fortaAdapter } from "./providers/forta";
import { byokSessionAdapter, genericHttpsAdapter } from "./providers/genericHttps";
import { exaAdapter } from "./providers/exa";
import { tavilyAdapter } from "./providers/tavily";
import { keystoneAdapter } from "./providers/keystone";
import { vantaAdapter } from "./providers/vanta";
import { sandboxAdapters } from "./providers/sandboxes";
import {
  discordAdapter,
  jiraAdapter,
  linearAdapter,
  notionAdapter,
  pagerDutyAdapter,
  slackAdapter,
  teamsAdapter,
} from "./providers/collaboration";
import {
  alertmanagerAdapter,
  comingSoonAdapters,
  datadogAdapter,
  githubAdapter,
  gitlabAdapter,
  sentryAdapter,
} from "./providers/observability";

export const CONNECTOR_ADAPTERS: ConnectorAdapter[] = [
  supabaseAdapter,
  stripeAdapter,
  fortaAdapter,
  genericHttpsAdapter,
  byokSessionAdapter,
  exaAdapter,
  tavilyAdapter,
  keystoneAdapter,
  vantaAdapter,
  slackAdapter,
  teamsAdapter,
  discordAdapter,
  pagerDutyAdapter,
  linearAdapter,
  jiraAdapter,
  notionAdapter,
  sentryAdapter,
  alertmanagerAdapter,
  datadogAdapter,
  githubAdapter,
  gitlabAdapter,
  ...sandboxAdapters,
  ...comingSoonAdapters,
];

export const CONNECTORS_BY_ID: Record<string, ConnectorAdapter> = Object.fromEntries(
  CONNECTOR_ADAPTERS.map((adapter) => [adapter.manifest.id, adapter]),
);

export function getConnector(providerId: string): ConnectorAdapter | null {
  return CONNECTORS_BY_ID[providerId] || null;
}

export function listManifests(): ConnectorManifest[] {
  return CONNECTOR_ADAPTERS.map((adapter) => adapter.manifest);
}
