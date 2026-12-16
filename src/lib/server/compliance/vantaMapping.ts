import type { VantaSecurityTask } from "@/lib/edition-hooks/complianceTypes";

/** Pure mapping from ChainRivals records to Vanta resources (no I/O; unit-tested). */

export type Severity = "critical" | "high" | "medium" | "low" | "info";

/** Vanta maps P0–P4 to remediation SLAs. */
export function vantaPriority(severity: string | null | undefined): VantaSecurityTask["priority"] {
  switch ((severity || "").toLowerCase()) {
    case "critical":
      return "P0";
    case "high":
      return "P1";
    case "medium":
      return "P2";
    case "low":
      return "P3";
    default:
      return "P4";
  }
}

/** The https base for links in Vanta (Vanta rejects non-https externalUrl values). */
export function vantaLinkBase(override?: string | null, env: Record<string, string | undefined> = process.env): string {
  const candidates = [override, env.APP_URL, env.NEXT_PUBLIC_APP_URL].map((v) => (v || "").trim().replace(/\/+$/, ""));
  const https = candidates.find((v) => /^https:\/\/[^\s/]+/i.test(v));
  if (!https) {
    throw new Error(
      "Vanta needs https links back to ChainRivals. Set APP_URL to this install's public https address, or fill \"ChainRivals https address for links\" on the Vanta connector.",
    );
  }
  return https;
}

const iso = (v: string | null | undefined) => (v ? new Date(v).toISOString() : undefined);

export interface ContractForVanta {
  id: string;
  chain: string;
  address: string;
  label: string | null;
  created_at: string;
  last_alert_at: string | null;
  last_block?: number | null;
  stream_seen_at?: string | null;
}

export interface AlertCounts {
  total: number;
  critical: number;
  high: number;
}

/** How a contract is being watched right now. */
export function monitoringMode(c: Pick<ContractForVanta, "stream_seen_at" | "last_block">, now = Date.now()): "live" | "polling" | "alerts_feed" {
  if (c.stream_seen_at && now - new Date(c.stream_seen_at).getTime() < 15 * 60_000) return "live";
  if (c.last_block != null) return "polling";
  return "alerts_feed";
}

/**
 * Custom Resource rows. The customProperties match the JSON Type Definition in docs/VANTA.md;
 * optional properties are left out when empty (JTD optionalProperties).
 */
export function contractsToCustomResources(
  contracts: ContractForVanta[],
  alerts: Map<string, AlertCounts>,
  linkBase: string,
  now = Date.now(),
) {
  const out: Array<{ displayName: string; uniqueId: string; externalUrl: string; customProperties: Record<string, unknown> }> = [];
  const byUnique = new Map<string, (typeof out)[number]>();
  for (const c of contracts) {
    // Several members may watch the same contract: Vanta gets one record per chain + address.
    const uniqueId = `chainrivals:contract:${c.chain.toLowerCase()}:${c.address.toLowerCase()}`;
    const counts = alerts.get(c.id) || { total: 0, critical: 0, high: 0 };
    const prior = byUnique.get(uniqueId);
    if (prior) {
      const p = prior.customProperties as Record<string, any>;
      p.alerts30d += counts.total;
      p.criticalAlerts30d += counts.critical;
      p.highAlerts30d += counts.high;
      const mode = monitoringMode(c, now);
      if (mode === "live" || (mode === "polling" && p.monitoring === "alerts_feed")) p.monitoring = mode;
      if (c.last_alert_at && (!p.lastAlertAt || c.last_alert_at > p.lastAlertAt)) p.lastAlertAt = iso(c.last_alert_at);
      continue;
    }
    const props: Record<string, unknown> = {
      chain: c.chain,
      address: c.address,
      label: c.label || "",
      monitoring: monitoringMode(c, now),
      alerts30d: counts.total,
      criticalAlerts30d: counts.critical,
      highAlerts30d: counts.high,
      monitoredSince: iso(c.created_at),
    };
    if (c.last_alert_at) props.lastAlertAt = iso(c.last_alert_at);
    const row = {
      displayName: c.label ? `${c.label} (${c.chain})` : `${c.chain} ${c.address}`,
      uniqueId,
      externalUrl: `${linkBase}/monitor?contract=${encodeURIComponent(c.id)}`,
      customProperties: props,
    };
    byUnique.set(uniqueId, row);
    out.push(row);
  }
  return out;
}

export interface CaseForVanta {
  id: string;
  title: string;
  severity: string | null;
  status: string;
  phase?: string | null;
  category?: string | null;
  source?: string | null;
  created_at: string;
  updated_at: string;
  /** When the case closed (migration 20261217000000); falls back to updated_at on older databases. */
  closed_at?: string | null;
  creator_email?: string | null;
}

export interface CaseTaskForVanta {
  id: string;
  investigation_id: string;
  title: string;
  status: string;
  created_at: string;
  updated_at: string;
  completed_at?: string | null;
  assignee_email?: string | null;
}

/** Cases (open, investigating, resolved, dismissed) and their tasks as Vanta Security Tasks. Drills are left out. */
export function casesToSecurityTasks(cases: CaseForVanta[], tasks: CaseTaskForVanta[], linkBase: string): VantaSecurityTask[] {
  const out: VantaSecurityTask[] = [];
  const byId = new Map<string, CaseForVanta>();
  for (const c of cases) {
    if (c.source === "drill") continue;
    byId.set(c.id, c);
    const state: VantaSecurityTask["taskState"] = c.status === "open" ? "OPEN" : c.status === "investigating" ? "IN_PROGRESS" : "CLOSED";
    const labels = ["chainrivals", "incident", `severity:${c.severity || "info"}`];
    if (c.category) labels.push(`category:${c.category}`);
    if (c.phase) labels.push(`phase:${c.phase}`);
    if (c.status === "dismissed") labels.push("dismissed");
    out.push({
      displayName: `Incident: ${c.title}`.slice(0, 250),
      uniqueId: `chainrivals:case:${c.id}`,
      externalUrl: `${linkBase}/investigator/cases/${c.id}`,
      taskId: c.id,
      taskTitle: c.title.slice(0, 250),
      createdTimestamp: iso(c.created_at)!,
      taskState: state,
      priority: vantaPriority(c.severity),
      assignees: c.creator_email ? [c.creator_email] : [],
      creator: c.creator_email || "ChainRivals",
      labels,
      updatedTimestamp: iso(c.updated_at),
      ...(state === "CLOSED" ? { closedTimestamp: iso(c.closed_at || c.updated_at) } : {}),
    });
  }
  for (const t of tasks) {
    const parent = byId.get(t.investigation_id);
    if (!parent) continue; // drill or a case outside this workspace
    const state: VantaSecurityTask["taskState"] = t.status === "open" ? "OPEN" : t.status === "in_progress" ? "IN_PROGRESS" : "CLOSED";
    const labels = ["chainrivals", "incident-task", `case:${parent.id}`];
    if (t.status === "cancelled") labels.push("cancelled");
    out.push({
      displayName: `${t.title} (${parent.title})`.slice(0, 250),
      uniqueId: `chainrivals:case-task:${t.id}`,
      externalUrl: `${linkBase}/investigator/cases/${parent.id}`,
      taskId: t.id,
      taskTitle: t.title.slice(0, 250),
      createdTimestamp: iso(t.created_at)!,
      taskState: state,
      priority: vantaPriority(parent.severity),
      assignees: t.assignee_email ? [t.assignee_email] : [],
      creator: parent.creator_email || "ChainRivals",
      labels,
      updatedTimestamp: iso(t.updated_at),
      ...(state === "CLOSED" ? { closedTimestamp: iso(t.completed_at || t.updated_at) } : {}),
    });
  }
  return out;
}

/**
 * Mass-deletion guard. Vanta deletes whatever a sync leaves out, so a list that suddenly empties
 * or halves is held for a person to confirm rather than sent: it is more often a fault (a wrong
 * workspace, a lost grant, a data problem) than real change, and it would erase audit evidence.
 */
export function dropGuard(previous: number | undefined, next: number): string | null {
  if (previous === undefined || previous === 0) return null;
  if (next === 0) return `Would remove all ${previous} records ChainRivals sent to Vanta. Held until a workspace admin confirms.`;
  if (previous >= 5 && next < previous * 0.5) {
    return `Would remove ${previous - next} of ${previous} records in Vanta. Held until a workspace admin confirms.`;
  }
  return null;
}
