import { useState, useEffect } from "react";
import Link from "next/link";
import ReactMarkdown from "react-markdown";
import {
  RotateCcw, Bell, AlertTriangle, ShieldAlert, Shield,
  Pause, Play, X, WifiOff, Briefcase,
} from "lucide-react";
import { SEV_COLORS } from "@/lib/constants";
import { fmtUSD, agoStr } from "@/lib/helpers";
import { callAIText } from "@/lib/api";
import { useToast } from "@/contexts/ToastContext";
import { useUsage } from "@/hooks/use-usage";
import {
  SevBadge, Spinner, Pill, SectionHead, DataCard,
  SecondaryBtn, PrimaryBtn, TextInput, EmptyState,
} from "@/components/shared-ui";
import { UpgradeLimitModal } from "@/components/auth/UpgradeLimitModal";
import { MonitoredContracts } from "@/components/monitor/MonitoredContracts";
import { ConnectToEnable } from "@/components/connectors/ConnectToEnable";
import { colors } from "@/design-system/tokens";
import { cn } from "@/lib/utils";
import { investigatorEscalationHref, isInvestigatorBundled } from "@/lib/edition";
import { authFetch } from "@/lib/authFetch";

interface ThreatAlert {
  id: string; sev: string; type: string; proto: string; chain: string;
  src: string; addr: string; msg: string; ts: string; tx: string;
  read: boolean; usdAtRisk: string | null;
}

type ByokSource = { name: string; url: string; token: string; auth: "bearer" | "x-api-key" | "none"; path: string };
const EMPTY_BYOK: ByokSource = { name: "", url: "", token: "", auth: "bearer", path: "alerts" };

export default function ThreatMonitor() {
  const toast = useToast();
  const { canRunAiAnalysis, recordAiAnalysis } = useUsage();
  const [upgradeLimitOpen, setUpgradeLimitOpen] = useState(false);
  const [alerts, setAlerts] = useState<ThreatAlert[]>([]);
  const [feedState, setFeedState] = useState<"loading" | "live" | "unconfigured" | "error">("loading");
  const [sourceHealth, setSourceHealth] = useState<Array<{ id: string; name: string; status: string; count: number }>>([]);
  const [byokSources, setByokSources] = useState<ByokSource[]>([]);
  const [byokDraft, setByokDraft] = useState<ByokSource>(EMPTY_BYOK);
  const [byokOpen, setByokOpen] = useState(false);
  const [byokError, setByokError] = useState("");
  const [paused, setPaused] = useState(false);
  const [sevFilter, setSevFilt] = useState("all");
  const [typeFilter, setTypeFilt] = useState("all");
  const [selected, setSelected] = useState<ThreatAlert | null>(null);
  const [aiText, setAiText] = useState("");
  const [aiLoading, setAiLoad] = useState(false);
  const [tab, setTab] = useState("feed");
  const [searchQ, setSearch] = useState("");
  useEffect(() => {
    async function refresh() {
      if (paused) return;
      try {
        const response = await fetch("/api/threat-intel", byokSources.length ? {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sources: byokSources }), cache: "no-store",
        } : { cache: "no-store" });
        const data = await response.json();
        if (!data.configured) { setFeedState("unconfigured"); setAlerts([]); setSourceHealth([]); return; }
        if (!response.ok) { setFeedState("error"); setByokError(data.error || "Unable to connect the requested BYOK feed."); return; }
        setAlerts(Array.isArray(data.alerts) ? data.alerts : []); setSourceHealth(Array.isArray(data.sources) ? data.sources : []); setFeedState("live");
      } catch { setFeedState("error"); }
    }
    refresh();
    const timer = setInterval(refresh, 30_000);
    return () => clearInterval(timer);
  }, [paused, byokSources]);

  useEffect(() => {
    if (feedState === "unconfigured" || feedState === "error") {
      setByokOpen(true);
    }
  }, [feedState]);

  function connectByokSource() {
    if (!byokDraft.name || !byokDraft.url) { setByokError("Provider name and HTTPS endpoint are required."); return; }
    setByokError("");
    setByokSources((current) => [...current, byokDraft]);
    setByokDraft(EMPTY_BYOK);
  }

  const visible = alerts.filter(a => {
    if (sevFilter !== "all" && a.sev !== sevFilter) return false;
    if (typeFilter !== "all" && a.type !== typeFilter) return false;
    if (searchQ && !a.proto.toLowerCase().includes(searchQ.toLowerCase()) && !a.type.toLowerCase().includes(searchQ.toLowerCase()) && !a.msg.toLowerCase().includes(searchQ.toLowerCase())) return false;
    return true;
  });

  const counts = { total: alerts.length, critical: alerts.filter(a => a.sev === "critical").length, high: alerts.filter(a => a.sev === "high").length };

  async function analyzeAlert(alert: ThreatAlert) {
    if (!canRunAiAnalysis) {
      setUpgradeLimitOpen(true);
      toast("Monthly AI analysis limit reached. Sign in or upgrade to Pro.", "warn");
      return;
    }
    setAiText(""); setAiLoad(true);
    try {
      const txt = await callAIText(`You are a senior DeFi security analyst. Analyze this third-party threat-feed alert as an unverified lead, not a confirmed incident. Do not assert maliciousness without corroborating evidence:

Alert Type: ${alert.type}
Protocol: ${alert.proto}
Chain: ${alert.chain}
Severity: ${alert.sev.toUpperCase()}
Alert Message: ${alert.msg}
Transaction: ${alert.tx}
${alert.usdAtRisk ? `Estimated USD at Risk: $${Number(alert.usdAtRisk).toLocaleString()}` : ""}

Provide a rapid-response security analysis covering:
**THREAT ASSESSMENT** — What is happening technically?
**IMMEDIATE IMPACT** — What funds, users, or contracts are at risk?
**ATTACK SIGNATURE** — What on-chain patterns confirm this is malicious?
**RESPONSE PLAYBOOK** — 3-5 specific immediate actions.
**SIMILAR INCIDENTS** — 1-2 real historical exploits that match this pattern.

Be concise, specific, and actionable.`, 1500);
      setAiText(txt);
      await recordAiAnalysis();
    } catch (e: unknown) { setAiText("Analysis failed: " + (e instanceof Error ? e.message : String(e))); }
    setAiLoad(false);
  }

  const protocolsInFeed = [...new Set(alerts.map((a) => a.proto).filter(Boolean))];

  function investigatorEscalation(alert: ThreatAlert) {
    return investigatorEscalationHref({
      title: `${alert.type} — ${alert.proto || "alert"}`,
      description: alert.msg,
      severity: alert.sev || "high",
      chain: alert.chain || "1",
      address: alert.addr || "",
      tx: alert.tx || "",
      source: "watchtower_alert",
      alert: JSON.stringify(alert),
    });
  }

  /**
   * Self-hosted install linked to ChainRivals Cloud: open the case directly in the linked workspace.
   * Not linked (or Cloud unreachable): fall back to the hand-off link.
   */
  async function escalateViaCloudLink(alert: ThreatAlert, fallbackHref: string) {
    const chain = alert.chain || "ethereum";
    const body = {
      title: `${alert.type} — ${alert.proto || "alert"}`.slice(0, 240),
      severity: ["critical", "high", "medium", "low", "info"].includes(alert.sev) ? alert.sev : "high",
      description: alert.msg,
      chains: [chain],
      addresses: alert.addr ? [{ chain, address: alert.addr, role: "unknown" }] : [],
      transactions: alert.tx ? [{ chain, txHash: alert.tx, role: "incident" }] : [],
      alertPayload: alert as unknown as Record<string, unknown>,
    };
    try {
      const r = await authFetch("/api/cloud-connection/escalate", { method: "POST", body: JSON.stringify(body) });
      const out = await r.json().catch(() => ({}));
      if (r.ok && out.url) {
        toast("Case opened in ChainRivals Cloud", "success");
        window.open(out.url, "_blank", "noopener,noreferrer");
        return;
      }
      if (r.status === 402 && out.upgradeUrl) {
        toast(out.error || "Investigator is not part of the linked workspace's plan.", "error");
        window.open(out.upgradeUrl, "_blank", "noopener,noreferrer");
        return;
      }
    } catch {
      /* fall back below */
    }
    window.open(fallbackHref, "_blank", "noopener,noreferrer");
  }

  const statusLabel = paused
    ? "PAUSED"
    : feedState === "live"
      ? "LIVE"
      : feedState === "loading"
        ? "CONNECTING"
        : "OFFLINE";

  const isLive = !paused && feedState === "live";
  const isConnecting = !paused && feedState === "loading";
  const isOffline = !paused && (feedState === "unconfigured" || feedState === "error");

  const byokCard = (
    <div
      className={cn(
        "mb-6 rounded-lg border bg-card p-4 sm:p-5",
        isOffline ? "border-amber-400/30 ring-1 ring-amber-400/10" : "border-border",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 font-mono text-xs font-bold text-foreground">
            {isOffline && <WifiOff className="size-4 shrink-0 text-amber-400" aria-hidden />}
            Bring your own intelligence feed
          </div>
          <p className="mt-1 font-mono text-[10px] leading-relaxed text-muted-foreground">
            Session-only credentials for approved provider APIs. Keys are never saved to this browser or returned by ChainRivals.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <SecondaryBtn onClick={() => setByokOpen((open) => !open)}>
            {byokOpen ? "Close BYOK" : "Connect BYOK"}
          </SecondaryBtn>
          {byokSources.length > 0 && (
            <SecondaryBtn onClick={() => { setByokSources([]); setByokError(""); }}>
              Disconnect ({byokSources.length})
            </SecondaryBtn>
          )}
        </div>
      </div>
      {byokOpen && (
        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <TextInput value={byokDraft.name} onChange={e => setByokDraft({ ...byokDraft, name: e.target.value })} placeholder="Provider name (e.g. Cyvers)" aria-label="BYOK provider name" />
          <TextInput value={byokDraft.url} onChange={e => setByokDraft({ ...byokDraft, url: e.target.value })} placeholder="https://api.provider.com/alerts" aria-label="BYOK provider endpoint" />
          <input
            value={byokDraft.token}
            onChange={e => setByokDraft({ ...byokDraft, token: e.target.value })}
            type="password"
            autoComplete="off"
            placeholder="API key (optional)"
            aria-label="BYOK API key"
            className="min-h-11 w-full rounded-lg border border-border bg-foreground/[0.03] px-3.5 py-2.5 font-mono text-sm text-foreground placeholder:text-muted-foreground/70 focus-visible:border-primary focus-visible:outline-none"
          />
          <select
            value={byokDraft.auth}
            onChange={e => setByokDraft({ ...byokDraft, auth: e.target.value as ByokSource["auth"] })}
            aria-label="BYOK authentication method"
            className="min-h-11 w-full rounded-lg border border-border bg-foreground/[0.03] px-3.5 py-2.5 font-mono text-sm text-foreground focus-visible:border-primary focus-visible:outline-none"
          >
            <option value="bearer">Bearer token</option>
            <option value="x-api-key">X-API-Key</option>
            <option value="none">No authentication</option>
          </select>
          <TextInput value={byokDraft.path} onChange={e => setByokDraft({ ...byokDraft, path: e.target.value })} placeholder="Alert array path (e.g. data.alerts)" aria-label="BYOK response array path" />
          <PrimaryBtn onClick={connectByokSource}>Connect this session</PrimaryBtn>
          {byokError && (
            <div className="col-span-full font-mono text-[10px] text-red-400">{byokError}</div>
          )}
          <div className="col-span-full font-mono text-[10px] leading-relaxed text-muted-foreground">
            Supported by default: Forta, GoPlus, Cyvers, Hypernative, Chainalysis, TRM, Elliptic, BlockSec, SlowMist, CertiK, and PeckShield. A deployment operator can add licensed provider domains with <code className="rounded bg-foreground/10 px-1">THREAT_INTEL_BYOK_ALLOWED_HOSTS</code>.
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="page-container py-8 sm:py-10">
      <SectionHead
        title="Threat Monitor"
        sub="Live signals from a configured, indexed threat feed. Never use unverified alerts as incident confirmation."
        right={
          <>
            <div
              className={cn(
                "inline-flex min-h-11 items-center gap-2 rounded-lg border px-3.5 py-2",
                paused && "border-border bg-card",
                isLive && "border-safe/25 bg-safe/10",
                isConnecting && "border-primary/25 bg-primary/10",
                isOffline && "border-amber-400/30 bg-amber-400/10",
              )}
            >
              <span
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  paused && "bg-muted-foreground",
                  isLive && "animate-pulse-dot bg-safe",
                  isConnecting && "animate-pulse-dot bg-primary",
                  isOffline && "bg-amber-400",
                )}
                aria-hidden
              />
              <span
                className={cn(
                  "font-mono text-[11px] font-bold",
                  paused && "text-muted-foreground",
                  isLive && "text-safe",
                  isConnecting && "text-primary",
                  isOffline && "text-amber-200",
                )}
              >
                {statusLabel}
              </span>
            </div>
            <SecondaryBtn onClick={() => setPaused(p => !p)}>
              {paused
                ? <><Play className="size-3.5 shrink-0" aria-hidden /> Resume</>
                : <><Pause className="size-3.5 shrink-0" aria-hidden /> Pause</>}
            </SecondaryBtn>
          </>
        }
      />

      <MonitoredContracts />

      {/* Offline / unconfigured: lead with BYOK */}
      {isOffline && byokCard}

      {feedState !== "live" && (
        <div className="mb-4 rounded-lg border border-amber-400/25 bg-amber-400/[0.06] px-3.5 py-3 font-mono text-[11px] leading-relaxed text-muted-foreground">
          {feedState === "unconfigured"
            ? "No deployment feed is configured. Connect a BYOK feed below, or configure a server-side source."
            : feedState === "loading"
              ? "Connecting to the threat feed…"
              : "The configured threat feed is currently unreachable. No alerts are being shown."}
        </div>
      )}

      {sourceHealth.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-1.5">
          {sourceHealth.map((source) => (
            <span
              key={source.id}
              className={cn(
                "rounded-md border px-2 py-1 font-mono text-[10px]",
                source.status === "live"
                  ? "border-safe/25 bg-safe/10 text-safe"
                  : "border-destructive/25 bg-destructive/10 text-red-400",
              )}
            >
              {source.name}: {source.status.toUpperCase()} ({source.count})
            </span>
          ))}
        </div>
      )}

      {/* When live/loading, BYOK sits after status messaging */}
      {!isOffline && byokCard}

      <ConnectToEnable
        title="Route alerts to your stack"
        description="Connect Slack, PagerDuty, or Linear in the Marketplace to notify teams and open incidents from Threat Monitor."
        providerIds={["slack", "pagerduty", "linear"]}
        module="threat_monitor"
        returnTo="/monitor"
        className="mb-6"
      />

      <div className="mb-6 grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
        <DataCard label="Total Alerts" value={counts.total} icon={<Bell />} color={colors.primaryHex} />
        <DataCard label="Critical" value={counts.critical} icon={<ShieldAlert />} color="#ef4444" />
        <DataCard label="High" value={counts.high} icon={<AlertTriangle />} color="#f97316" />
        <DataCard
          label="Protocols in feed"
          value={protocolsInFeed.length}
          icon={<Shield />}
          color={colors.safeHex}
          sub={feedState === "live" ? "from live alerts only" : "awaiting live feed"}
        />
      </div>

      <div className="mb-5 flex gap-0 overflow-x-auto border-b border-border" role="tablist" aria-label="Threat monitor sections">
        {([["feed", "Alert Feed"], ["protocols", "Protocols"], ["metrics", "Coverage"]] as const).map(([id, lbl]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(
              "min-h-11 shrink-0 border-b-2 px-4 py-2.5 font-mono text-xs font-semibold transition-colors focus-visible:outline-none",
              tab === id
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {lbl}
          </button>
        ))}
      </div>

      {tab === "feed" && (
        <div className={cn("grid gap-4 align-top", selected ? "grid-cols-1 lg:grid-cols-[1fr_minmax(300px,420px)]" : "grid-cols-1")}>
          <div>
            <div className="mb-3.5 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              <TextInput
                value={searchQ}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search alerts…"
                aria-label="Search alerts"
                className="min-w-0 flex-1 sm:min-w-[180px]"
              />
              <div className="chip-scroll min-w-0 flex-1 items-center">
                {["all", "critical", "high", "medium", "low"].map(f => (
                  <Pill
                    key={f}
                    active={sevFilter === f}
                    onClick={() => setSevFilt(f)}
                    color={f === "all" ? colors.primaryHex : SEV_COLORS[f] || colors.primaryHex}
                  >
                    {f === "all" ? "All" : f.charAt(0).toUpperCase() + f.slice(1)}
                  </Pill>
                ))}
                <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{visible.length} alerts</span>
              </div>
            </div>

            <div className="surface-card max-h-[620px] overflow-y-auto">
              {visible.length === 0 ? (
                <EmptyState
                  title="No alerts match filters"
                  description={
                    feedState === "unconfigured"
                      ? "Connect a BYOK feed or configure a server-side source to start receiving alerts."
                      : feedState === "error"
                        ? "The threat feed is unreachable. Check your connection or BYOK credentials."
                        : "Try clearing search or severity filters."
                  }
                />
              ) : (
                visible.map(a => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => { setSelected(a); setAiText(""); }}
                    className={cn(
                      "flex w-full min-h-11 items-start gap-3 border-b border-foreground/[0.04] px-4 py-3.5 text-left transition-colors focus-visible:outline-none sm:px-5",
                      selected?.id === a.id
                        ? "bg-primary/[0.08]"
                        : "hover:bg-foreground/[0.03]",
                    )}
                  >
                    <span
                      className={cn(
                        "mt-1.5 size-1.5 shrink-0 rounded-full",
                        a.sev === "critical" && "animate-pulse-dot",
                      )}
                      style={{ background: SEV_COLORS[a.sev] || "hsl(var(--muted-foreground))" }}
                      aria-hidden
                    />
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex flex-wrap items-center gap-2">
                        <SevBadge sev={a.sev} />
                        <span className="font-display text-xs font-bold text-foreground">{a.type}</span>
                        <span className="font-mono text-[11px] font-semibold text-muted-foreground">{a.proto}</span>
                        {a.type.startsWith("web_report") && (
                          <span
                            title="Found by web search (Exa / Tavily). Someone reported this; confirm it on-chain before acting."
                            className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-amber-400"
                          >
                            Web report · unverified
                          </span>
                        )}
                        {a.usdAtRisk && (
                          <span className="font-mono text-[11px] font-bold text-red-400">
                            ~{fmtUSD(Number(a.usdAtRisk))} at risk
                          </span>
                        )}
                      </div>
                      <div className="mb-1 font-mono text-xs leading-relaxed text-foreground">{a.msg}</div>
                      <div className="font-mono text-[10px] text-muted-foreground">{agoStr(a.ts)} · src: {a.src}</div>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>

          {selected && (
            <div className="surface-card sticky top-[74px] animate-text-reveal p-5 sm:p-6">
              <div className="mb-3.5 flex items-start justify-between gap-3">
                <div>
                  <SevBadge sev={selected.sev} size="lg" />
                  <div className="mt-2 font-display text-lg font-bold text-foreground">{selected.type}</div>
                  <div className="font-mono text-[11px] text-muted-foreground">
                    {selected.proto} · {new Date(selected.ts).toLocaleTimeString()}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  aria-label="Close alert detail"
                  className="touch-target inline-flex items-center justify-center rounded-md border border-border bg-background text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none"
                >
                  <X className="size-4" aria-hidden />
                </button>
              </div>

              <div className="mb-3.5 rounded-lg border border-border bg-background px-3.5 py-2.5 font-mono text-xs leading-relaxed text-foreground">
                {selected.msg}
              </div>

              {selected.usdAtRisk && (
                <div className="mb-3.5 rounded-lg border border-destructive/25 bg-destructive/[0.06] px-3.5 py-2.5">
                  <div className="mb-0.5 font-mono text-[10px] font-bold uppercase tracking-widest text-red-400">
                    Estimated at Risk
                  </div>
                  <div className="font-display text-xl font-bold text-red-500">
                    {fmtUSD(Number(selected.usdAtRisk))}
                  </div>
                </div>
              )}

              <div className="mb-3.5">
                {(() => {
                  const escalation = investigatorEscalation(selected);
                  return (
                    <Link
                      href={escalation.href}
                      target={escalation.external ? "_blank" : undefined}
                      rel={escalation.external ? "noopener noreferrer" : undefined}
                      onClick={(e) => {
                        if (!escalation.external) return;
                        e.preventDefault();
                        void escalateViaCloudLink(selected, escalation.href);
                      }}
                    >
                      <PrimaryBtn className="!min-h-10 w-full !text-[11px]">
                        <Briefcase className="size-3.5 shrink-0" aria-hidden />
                        {escalation.external ? "Escalate to ChainRivals Investigator" : "Open in Investigator"}
                      </PrimaryBtn>
                    </Link>
                  );
                })()}
                <p className="mt-1.5 font-mono text-[10px] text-muted-foreground">
                  {isInvestigatorBundled()
                    ? "Creates an Investigator case seeded from this alert. Unverified feed items remain leads until corroborated."
                    : "Hands this alert to ChainRivals Cloud for cross-chain fund tracing and freeze requests. Unverified feed items remain leads until corroborated."}
                </p>
              </div>

              <div className="border-t border-border pt-3.5">
                <div className="mb-3 flex flex-wrap items-center gap-3">
                  <div className="font-mono text-[10px] font-bold uppercase tracking-widest text-primary">
                    AI Rapid Response
                  </div>
                  {aiLoading && <Spinner size={13} />}
                  {!aiText && !aiLoading && (
                    <PrimaryBtn onClick={() => selected && analyzeAlert(selected)} className="!min-h-10 !px-3.5 !text-[11px]">
                      Run AI Rapid Response
                    </PrimaryBtn>
                  )}
                  {aiText && !aiLoading && (
                    <button
                      type="button"
                      onClick={() => selected && analyzeAlert(selected)}
                      disabled={aiLoading}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 font-mono text-[11px] font-semibold text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:outline-none disabled:opacity-50"
                    >
                      <RotateCcw className="size-3.5 shrink-0" aria-hidden />
                      Re-Analyse
                    </button>
                  )}
                </div>
                {!aiText && !aiLoading && (
                  <p className="mb-3 font-mono text-[11px] text-muted-foreground">
                    Generate AI rapid-response analysis on demand (uses AI credits).
                  </p>
                )}
                {aiLoading && !aiText && (
                  <div className="font-mono text-xs italic text-muted-foreground">Analyzing threat…</div>
                )}
                {aiText && !aiLoading && (
                  <div className="prose prose-sm prose-invert max-h-[340px] max-w-none overflow-y-auto font-mono text-xs prose-headings:font-display prose-headings:font-bold prose-headings:text-foreground prose-p:text-foreground prose-p:leading-relaxed prose-strong:text-foreground prose-ul:text-foreground prose-li:marker:text-primary prose-code:rounded prose-code:bg-white/10 prose-code:px-1 prose-code:py-0.5 prose-code:before:content-none prose-code:after:content-none prose-pre:rounded-lg prose-pre:border prose-pre:border-border prose-pre:bg-white/[0.06] prose-pre:text-[11px]">
                    <ReactMarkdown>{aiText}</ReactMarkdown>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === "protocols" && (
        <div className="animate-text-reveal">
          {protocolsInFeed.length === 0 ? (
            <EmptyState
              title="No protocol labels in the live feed"
              description="Protocol Risk scores are not fabricated. When alerts include protocol names, they appear here with alert counts from the feed only."
            />
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {protocolsInFeed.map((name) => {
                const related = alerts.filter((a) => a.proto === name);
                return (
                  <div key={name} className="surface-card p-5">
                    <div className="mb-0.5 font-display text-[15px] font-bold text-foreground">{name}</div>
                    <div className="font-mono text-[11px] text-muted-foreground">
                      {related.length} alert{related.length === 1 ? "" : "s"} in current feed window
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1">
                      {[...new Set(related.map((a) => a.sev))].map((sev) => (
                        <SevBadge key={sev} sev={sev} />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === "metrics" && (
        <div className="animate-text-reveal space-y-3">
          <EmptyState
            title="Live chain metrics not configured"
            description="Chain TPS, gas, and mempool panels previously showed placeholder numbers and have been removed. Connect a real metrics/observability connector when available, or rely on the Alert Feed above."
          />
          <div className="rounded-lg border border-border bg-card p-4 font-mono text-[11px] text-muted-foreground">
            Feed state: <span className="text-foreground">{feedState}</span>
            {" · "}
            Sources: {sourceHealth.length || 0}
            {" · "}
            Alerts loaded: {alerts.length}
          </div>
        </div>
      )}
      <UpgradeLimitModal open={upgradeLimitOpen} onOpenChange={setUpgradeLimitOpen} limitType="ai" />
    </div>
  );
}
