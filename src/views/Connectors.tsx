"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  CreditCard, Shield, Radio, Key, Search, Globe, MessageSquare, Users, MessageCircle,
  Bell, Kanban, Ticket, BookOpen, Bug, Activity, LineChart, Github, Code, Package, Gauge,
  Database, Plug, CheckCircle2, AlertTriangle, X, Copy, Box, Cpu, Server, TrainFront, Container, Stamp, ShieldCheck, RefreshCw,
} from "lucide-react";
import { authFetch } from "@/lib/authFetch";
import { useToast } from "@/contexts/ToastContext";
import { useAuth } from "@/contexts/AuthContext";
import {
  SectionHead, PrimaryBtn, SecondaryBtn, TextInput, Spinner, EmptyState, Pill,
} from "@/components/shared-ui";
import { cn } from "@/lib/utils";
import { colors } from "@/design-system/tokens";

type CatalogEntry = {
  id: string;
  name: string;
  tagline: string;
  description: string;
  category: string;
  icon: string;
  publisher: string;
  authKind: string;
  capabilities: Array<{ id: string; label: string; description?: string }>;
  compatibleModules: string[];
  featured?: boolean;
  comingSoon?: boolean;
  stability?: "experimental" | "beta";
  stabilityNote?: string;
  credentialFields?: Array<{ key: string; label: string; type: string; required?: boolean; placeholder?: string }>;
  setupHints?: string[];
  docsUrl?: string;
  installation: null | {
    id: string;
    status: string;
    health: string;
    lastError: string | null;
    config: Record<string, unknown>;
    grants: Array<{ moduleId: string; capabilities: string[] }>;
    usingEnvFallback?: boolean;
  };
};

const CATEGORIES = [
  { id: "all", label: "All" },
  { id: "cloud", label: "Cloud & Platform" },
  { id: "sandbox", label: "Sandboxes & Compute" },
  { id: "billing", label: "Billing" },
  { id: "security_intelligence", label: "Security Intelligence" },
  { id: "web_research", label: "Web Search & Research" },
  { id: "collaboration", label: "Collaboration" },
  { id: "observability", label: "Observability" },
  { id: "developer", label: "Developer Tools" },
  { id: "incident_management", label: "Incident Management" },
  { id: "evidence", label: "Evidence & Notarisation" },
  { id: "compliance", label: "Compliance" },
];

const INBOUND_WEBHOOK_CAPABILITIES = new Set(["observe.ingest", "repo.events"]);

const MODULE_LABELS: Record<string, string> = {
  billing: "Billing",
  threat_monitor: "Threat Monitor",
  exploit_intel: "Exploit Intel",
  platform: "Platform",
  watchtower: "WatchTower",
  investigator: "Investigator",
  agents: "Agents",
};

const ICONS: Record<string, typeof Plug> = {
  CreditCard, Shield, Radio, Key, Search, Globe, MessageSquare, Users, MessageCircle,
  Bell, Kanban, Ticket, BookOpen, Bug, Activity, LineChart, Github, Code, Package, Gauge,
  Database, Plug, Box, Cpu, Server, TrainFront, Container, Stamp, ShieldCheck,
};

function Icon({ name }: { name: string }) {
  const Comp = ICONS[name] || Plug;
  return <Comp className="size-5 shrink-0 text-primary" aria-hidden />;
}

export default function Connectors() {
  const toast = useToast();
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<"discover" | "installed">("discover");
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [workspace, setWorkspace] = useState<{ name: string; role: string | null; memberships: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get("provider") || null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [selectedModules, setSelectedModules] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const response = await authFetch("/api/connectors/catalog");
      const data = await response.json();
      setCatalog(Array.isArray(data.catalog) ? data.catalog : []);
      setWorkspace(data.workspace ?? null);
    } catch {
      toast("Unable to load connectors catalog.", "error");
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    const fromPath = typeof window !== "undefined" ? window.location.pathname.split("/").pop() : null;
    if (fromPath && fromPath !== "connectors" && catalog.some((c) => c.id === fromPath)) {
      setSelectedId(fromPath);
    }
    const provider = searchParams.get("provider");
    if (provider) setSelectedId(provider);
    if (searchParams.get("intent") === "connect") setWizardOpen(true);
  }, [searchParams, catalog]);

  const selected = catalog.find((c) => c.id === selectedId) || null;

  const filtered = useMemo(() => {
    return catalog.filter((entry) => {
      if (category !== "all" && entry.category !== category) return false;
      const q = query.toLowerCase();
      if (!q) return true;
      return (
        entry.name.toLowerCase().includes(q)
        || entry.tagline.toLowerCase().includes(q)
        || entry.capabilities.some((c) => c.label.toLowerCase().includes(q) || c.id.includes(q))
      );
    });
  }, [catalog, category, query]);

  const installed = catalog.filter((c) => c.installation && !c.installation.usingEnvFallback);
  const featured = filtered.filter((c) => c.featured && !c.comingSoon);

  function openConnect(entry: CatalogEntry) {
    if (entry.comingSoon) {
      toast("This connector is coming soon.", "info");
      return;
    }
    if (entry.authKind === "session_byok") {
      toast("Open Threat Monitor and use Connect BYOK for session feeds.", "info");
      return;
    }
    if (!user) {
      toast("Sign in to connect integrations.", "warn");
      return;
    }
    setSelectedId(entry.id);
    setCredentials({});
    setSelectedModules(entry.compatibleModules.slice());
    setWizardOpen(true);
  }

  async function submitConnect() {
    if (!selected) return;
    setBusy(true);
    try {
      const response = await authFetch("/api/connectors/installations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          providerId: selected.id,
          credentials,
          grants: selectedModules.map((moduleId) => ({
            moduleId,
            capabilities: selected.capabilities.map((c) => c.id),
          })),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Connect failed.");
      toast(`${selected.name} connected.`, "success");
      setWizardOpen(false);
      await refresh();
      const returnTo = searchParams.get("returnTo");
      if (returnTo) window.location.href = returnTo;
    } catch (error: any) {
      toast(error.message || "Connect failed.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function disconnect(entry: CatalogEntry) {
    if (!entry.installation || entry.installation.usingEnvFallback) return;
    if (!confirm(`Disconnect ${entry.name}?`)) return;
    setBusy(true);
    try {
      const response = await authFetch(`/api/connectors/installations/${entry.installation.id}`, { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Disconnect failed.");
      toast(`${entry.name} disconnected.`, "success");
      await refresh();
    } catch (error: any) {
      toast(error.message || "Disconnect failed.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function testConnection(entry: CatalogEntry) {
    if (!entry.installation || entry.installation.usingEnvFallback) return;
    setBusy(true);
    try {
      const response = await authFetch(`/api/connectors/installations/${entry.installation.id}/test`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || data.error || "Test failed.");
      toast(data.message || "Connection healthy.", "success");
      await refresh();
    } catch (error: any) {
      toast(error.message || "Test failed.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-container py-8 sm:py-10">
      <SectionHead
        title="Connectors"
        sub={
          workspace && workspace.memberships > 1
            ? `Connections for the ${workspace.name} workspace${workspace.role ? ` (you are ${workspace.role === "member" ? "a member" : `an ${workspace.role}`})` : ""}. They apply to everyone in it. Switch workspace in Investigator → Team.`
            : "Discover and connect tools across Threat Monitor, Exploit Intel, Billing, and more—one Marketplace for the ChainRivals platform."
        }
        right={
          <div className="flex gap-0 overflow-x-auto rounded-lg border border-border">
            {(["discover", "installed"] as const).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={cn(
                  "min-h-11 px-4 font-mono text-xs font-semibold capitalize",
                  tab === id ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {id}{id === "installed" ? ` (${installed.length})` : ""}
              </button>
            ))}
          </div>
        }
      />

      {tab === "discover" && (
        <>
          <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center">
            <TextInput
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search connectors…"
              aria-label="Search connectors"
              className="flex-1"
            />
          </div>
          <div className="chip-scroll mb-5 flex gap-1.5">
            {CATEGORIES.map((c) => (
              <Pill key={c.id} active={category === c.id} onClick={() => setCategory(c.id)} color={colors.primaryHex}>
                {c.label}
              </Pill>
            ))}
          </div>

          {loading ? (
            <div className="flex justify-center py-16"><Spinner size={22} /></div>
          ) : (
            <>
              {featured.length > 0 && category === "all" && !query && (
                <div className="mb-6">
                  <div className="mb-2 font-mono text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Featured</div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                    {featured.slice(0, 6).map((entry) => (
                      <ConnectorCard key={entry.id} entry={entry} onOpen={() => setSelectedId(entry.id)} onConnect={() => openConnect(entry)} />
                    ))}
                  </div>
                </div>
              )}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {filtered.map((entry) => (
                  <ConnectorCard key={entry.id} entry={entry} onOpen={() => setSelectedId(entry.id)} onConnect={() => openConnect(entry)} />
                ))}
              </div>
              {filtered.length === 0 && (
                <EmptyState title="No connectors match" description="Try another category or search term." />
              )}
            </>
          )}
        </>
      )}

      {tab === "installed" && (
        loading ? (
          <div className="flex justify-center py-16"><Spinner size={22} /></div>
        ) : installed.length === 0 ? (
          <EmptyState
            title="No connectors installed"
            description="Browse the Marketplace to connect Slack, Stripe, Exa, Forta, and more."
          />
        ) : (
          <div className="grid grid-cols-1 gap-2">
            {installed.map((entry) => (
              <div key={entry.id} className="surface-card flex flex-wrap items-center gap-3 p-4">
                <Icon name={entry.icon} />
                <div className="min-w-0 flex-1">
                  <div className="font-display text-sm font-bold text-foreground">{entry.name}</div>
                  <div className="font-mono text-[10px] text-muted-foreground">
                    {entry.installation?.health?.toUpperCase()} · {entry.installation?.status}
                    {entry.installation?.lastError ? ` · ${entry.installation.lastError}` : ""}
                  </div>
                </div>
                <SecondaryBtn onClick={() => testConnection(entry)} disabled={busy}>Test</SecondaryBtn>
                <SecondaryBtn onClick={() => setSelectedId(entry.id)}>Configure</SecondaryBtn>
                <SecondaryBtn onClick={() => disconnect(entry)} disabled={busy}>Disconnect</SecondaryBtn>
              </div>
            ))}
          </div>
        )
      )}

      {selected && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" role="dialog" aria-modal>
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-xl border border-border bg-card p-5 sm:rounded-xl">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <Icon name={selected.icon} />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-lg font-bold text-foreground">{selected.name}</span>
                    <StabilityBadge stability={selected.stability} />
                  </div>
                  <div className="font-mono text-[11px] text-muted-foreground">{selected.publisher} · {selected.authKind}</div>
                </div>
              </div>
              <button type="button" aria-label="Close" className="touch-target" onClick={() => { setSelectedId(null); setWizardOpen(false); }}>
                <X className="size-4" />
              </button>
            </div>
            <p className="mb-4 font-mono text-xs leading-relaxed text-muted-foreground">{selected.description}</p>

            {selected.stability && (
              <div
                role="note"
                className="mb-4 flex items-start gap-2 rounded-lg border border-amber-400/25 bg-amber-400/10 px-3 py-2 font-mono text-[11px] text-amber-100"
              >
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-400" />
                <span>
                  {selected.stabilityNote
                    || (selected.stability === "experimental"
                      ? "Experimental: this integration may change or break. Use it for testing, not production."
                      : "Beta: this integration works but may still change.")}
                </span>
              </div>
            )}

            <div className="mb-3 font-mono text-[10px] font-bold uppercase tracking-widest text-primary">Permissions</div>
            <ul className="mb-4 space-y-1">
              {selected.capabilities.map((cap) => (
                <li key={cap.id} className="flex gap-2 font-mono text-[11px] text-foreground">
                  <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-safe" />
                  <span>{cap.label}{cap.description ? ` — ${cap.description}` : ""}</span>
                </li>
              ))}
            </ul>

            <div className="mb-3 font-mono text-[10px] font-bold uppercase tracking-widest text-primary">Works with</div>
            <div className="mb-4 flex flex-wrap gap-1.5">
              {selected.compatibleModules.map((m) => (
                <span key={m} className="rounded-md border border-border px-2 py-1 font-mono text-[10px] text-muted-foreground">
                  {MODULE_LABELS[m] || m}
                </span>
              ))}
            </div>

            {selected.installation?.usingEnvFallback && (
              <div className="mb-4 rounded-lg border border-amber-400/25 bg-amber-400/10 px-3 py-2 font-mono text-[11px] text-amber-100">
                Currently using environment variables. Connect here to manage credentials in the Marketplace (takes precedence when healthy).
              </div>
            )}

            {selected.installation && !selected.installation.usingEnvFallback && (
              <div className="mb-4 rounded-lg border border-safe/25 bg-safe/10 px-3 py-2 font-mono text-[11px] text-safe">
                Connected · health {selected.installation.health}
              </div>
            )}

            {selected.id === "vanta" && selected.installation && !selected.installation.usingEnvFallback
              && !selected.installation.id.startsWith("env:") && (
              <VantaSyncBox installationId={selected.installation.id} onSynced={refresh} />
            )}

            {selected.installation && !selected.installation.usingEnvFallback
              && selected.capabilities.some((c) => INBOUND_WEBHOOK_CAPABILITIES.has(c.id))
              && !selected.installation.id.startsWith("env:") && (
              <WebhookUrlBox installationId={selected.installation.id} />
            )}

            {selected.id === "stripe" && (
              <div className="mb-4 rounded-lg border border-border bg-foreground/[0.03] px-3 py-2 font-mono text-[10px] text-muted-foreground">
                Stripe billing webhooks should target <code className="text-foreground">/api/billing/webhook</code> (not the generic connectors webhook).
              </div>
            )}

            {(selected.setupHints?.length || 0) > 0 && (
              <ul className="mb-4 list-disc space-y-1 pl-4 font-mono text-[11px] text-muted-foreground">
                {selected.setupHints!.map((hint) => (
                  <li key={hint}>{hint}</li>
                ))}
              </ul>
            )}

            {!wizardOpen ? (
              <div className="flex flex-wrap gap-2">
                {selected.comingSoon ? (
                  <SecondaryBtn disabled>Coming soon</SecondaryBtn>
                ) : selected.installation && !selected.installation.usingEnvFallback ? (
                  <>
                    <SecondaryBtn onClick={() => testConnection(selected)} disabled={busy}>Test connection</SecondaryBtn>
                    <PrimaryBtn onClick={() => openConnect(selected)}>Update credentials</PrimaryBtn>
                    <SecondaryBtn onClick={() => disconnect(selected)} disabled={busy}>Disconnect</SecondaryBtn>
                  </>
                ) : (
                  <PrimaryBtn onClick={() => openConnect(selected)}>Connect</PrimaryBtn>
                )}
                {selected.docsUrl && (
                  <a href={selected.docsUrl} target="_blank" rel="noreferrer">
                    <SecondaryBtn>Docs</SecondaryBtn>
                  </a>
                )}
                {selected.id === "byok_session" && (
                  <Link href="/monitor"><SecondaryBtn>Open Threat Monitor</SecondaryBtn></Link>
                )}
              </div>
            ) : (
              <div className="space-y-3 border-t border-border pt-4">
                <div className="font-mono text-[10px] font-bold uppercase tracking-widest text-primary">Connect wizard</div>
                <p className="font-mono text-[11px] text-muted-foreground">Review permissions above, then provide credentials and choose modules.</p>
                {(selected.credentialFields || []).map((field) => (
                  <label key={field.key} className="block">
                    <span className="mb-1 block font-mono text-[10px] text-muted-foreground">{field.label}</span>
                    <input
                      type={field.type === "password" ? "password" : "text"}
                      value={credentials[field.key] || ""}
                      onChange={(e) => setCredentials((c) => ({ ...c, [field.key]: e.target.value }))}
                      placeholder={field.placeholder}
                      autoComplete="off"
                      className="min-h-11 w-full rounded-lg border border-border bg-foreground/[0.03] px-3.5 py-2.5 font-mono text-sm text-foreground"
                    />
                  </label>
                ))}
                <div className="font-mono text-[10px] text-muted-foreground">Enable for modules</div>
                <div className="flex flex-wrap gap-1.5">
                  {selected.compatibleModules.map((m) => {
                    const active = selectedModules.includes(m);
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setSelectedModules((curr) => active ? curr.filter((x) => x !== m) : [...curr, m])}
                        className={cn(
                          "rounded-md border px-2 py-1 font-mono text-[10px]",
                          active ? "border-primary/40 bg-primary/15 text-primary" : "border-border text-muted-foreground",
                        )}
                      >
                        {MODULE_LABELS[m] || m}
                      </button>
                    );
                  })}
                </div>
                <div className="flex gap-2 pt-2">
                  <PrimaryBtn onClick={submitConnect} disabled={busy}>{busy ? "Connecting…" : "Accept & connect"}</PrimaryBtn>
                  <SecondaryBtn onClick={() => setWizardOpen(false)} disabled={busy}>Cancel</SecondaryBtn>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface VantaSync {
  ok: boolean;
  at: string;
  trigger: "manual" | "schedule";
  parts: Array<{ type: "monitored_contracts" | "security_tasks"; status: "synced" | "skipped" | "failed" | "held" | "cleared"; count?: number; reason?: string }>;
  error?: string;
  stale?: Array<{ type: string; since: string | null }>;
}

const VANTA_PART_LABEL = { monitored_contracts: "Monitored contracts", security_tasks: "Incident cases and tasks" } as const;

function VantaSyncBox({ installationId, onSynced }: { installationId: string; onSynced: () => void }) {
  const toast = useToast();
  const [syncs, setSyncs] = useState<VantaSync[] | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await authFetch(`/api/connectors/installations/${installationId}/sync`);
      const data = await response.json();
      setSyncs(Array.isArray(data.syncs) ? data.syncs : []);
    } catch {
      setSyncs([]);
    }
  }, [installationId]);

  useEffect(() => { load(); }, [load]);

  async function syncNow(body?: Record<string, unknown>) {
    setSyncing(true);
    setConfirmClear(false);
    try {
      const response = await authFetch(`/api/connectors/installations/${installationId}/sync`, {
        method: "POST",
        ...(body ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {}),
      });
      const data = (await response.json()) as VantaSync & { error?: string };
      if (response.status >= 400 && !data.parts?.length) throw new Error(data.error || "Sync failed.");
      const done = body?.clear ? "Removed ChainRivals records from Vanta." : "Synced to Vanta.";
      toast(data.ok ? done : data.error || "Sync finished with problems.", data.ok ? "success" : "error");
      await load();
      onSynced();
    } catch (error: any) {
      toast(error.message || "Sync failed.", "error");
    } finally {
      setSyncing(false);
    }
  }

  const last = syncs?.[0];
  return (
    <div className="mb-4 rounded-lg border border-border bg-foreground/[0.03] px-3 py-2">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="font-mono text-[10px] font-bold uppercase tracking-widest text-primary">Vanta sync</div>
        <button
          type="button"
          onClick={() => syncNow()}
          disabled={syncing}
          className="touch-target inline-flex items-center gap-1 font-mono text-[10px] text-muted-foreground hover:text-foreground disabled:opacity-50"
        >
          <RefreshCw className={cn("size-3", syncing && "animate-spin")} aria-hidden /> {syncing ? "Syncing…" : "Sync now"}
        </button>
      </div>
      {syncs === null ? (
        <Spinner />
      ) : !last ? (
        <p className="font-mono text-[11px] text-muted-foreground">Not synced yet. Syncs run hourly, or press Sync now.</p>
      ) : (
        <div className="space-y-1 font-mono text-[11px]">
          <div className="text-muted-foreground">
            Last sync {new Date(last.at).toLocaleString()} ({last.trigger === "manual" ? "manual" : "scheduled"})
          </div>
          {last.parts.map((p) => (
            <div key={p.type} className={cn(p.status === "failed" ? "text-destructive" : p.status === "skipped" ? "text-muted-foreground" : "text-safe")}>
              {VANTA_PART_LABEL[p.type]}: {p.status === "synced" ? `${p.count ?? 0} sent` : p.status === "cleared" ? "removed from Vanta" : p.status}
              {p.reason ? ` — ${p.reason}` : ""}
            </div>
          ))}
          {last.error && !last.parts.length && <div className="text-destructive">{last.error}</div>}
          {last.stale?.length ? (
            <div className="text-destructive">Vanta is showing records over a day old. Fix the problem above or remove them from Vanta.</div>
          ) : null}
          {last.parts.some((p) => p.status === "held") && (
            <button
              type="button"
              onClick={() => syncNow({ confirmDrop: true })}
              disabled={syncing}
              className="touch-target mt-1 font-mono text-[11px] text-primary underline-offset-2 hover:underline disabled:opacity-50"
            >
              I checked: send anyway
            </button>
          )}
        </div>
      )}
      <div className="mt-2 border-t border-border pt-2 font-mono text-[10px] text-muted-foreground">
        {confirmClear ? (
          <span className="inline-flex flex-wrap items-center gap-2">
            Remove everything ChainRivals sent to Vanta?
            <button type="button" onClick={() => syncNow({ clear: true, confirm: "remove" })} disabled={syncing} className="touch-target text-destructive hover:underline">
              Remove
            </button>
            <button type="button" onClick={() => setConfirmClear(false)} className="touch-target hover:text-foreground">
              Cancel
            </button>
          </span>
        ) : (
          <button type="button" onClick={() => setConfirmClear(true)} disabled={syncing} className="touch-target hover:text-foreground">
            Remove ChainRivals records from Vanta (do this before disconnecting)
          </button>
        )}
      </div>
    </div>
  );
}

function WebhookUrlBox({ installationId }: { installationId: string }) {
  const toast = useToast();
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const url = `${origin}/api/connectors/webhooks/${installationId}`;
  return (
    <div className="mb-4 rounded-lg border border-border bg-foreground/[0.03] px-3 py-2">
      <div className="mb-1 font-mono text-[10px] font-bold uppercase tracking-widest text-primary">Inbound webhook URL</div>
      <div className="flex items-start gap-2">
        <code className="min-w-0 flex-1 break-all font-mono text-[10px] text-muted-foreground">{url}</code>
        <button
          type="button"
          className="touch-target shrink-0 text-muted-foreground hover:text-foreground"
          aria-label="Copy webhook URL"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              toast("Webhook URL copied.", "success");
            } catch {
              toast("Unable to copy.", "error");
            }
          }}
        >
          <Copy className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

function StabilityBadge({ stability }: { stability?: "experimental" | "beta" }) {
  if (!stability) return null;
  const label = stability === "experimental" ? "EXPERIMENTAL" : "BETA";
  return (
    <span
      title={stability === "experimental" ? "Pre-release integration: may change or break" : "Beta: may still change"}
      className="inline-flex items-center gap-1 rounded border border-amber-400/40 bg-amber-400/10 px-1.5 py-0.5 font-mono text-[9px] font-bold text-amber-400"
    >
      <AlertTriangle className="size-2.5" aria-hidden /> {label}
    </span>
  );
}

function ConnectorCard({
  entry,
  onOpen,
  onConnect,
}: {
  entry: CatalogEntry;
  onOpen: () => void;
  onConnect: () => void;
}) {
  const connected = Boolean(entry.installation);
  return (
    <div className="surface-card flex flex-col gap-3 p-4">
      <button type="button" onClick={onOpen} className="flex items-start gap-3 text-left">
        <Icon name={entry.icon} />
        <div className="min-w-0 flex-1">
          <div className="mb-0.5 flex flex-wrap items-center gap-2">
            <span className="font-display text-sm font-bold text-foreground">{entry.name}</span>
            {connected && (
              <span className="rounded border border-safe/25 bg-safe/10 px-1.5 py-0.5 font-mono text-[9px] font-bold text-safe">
                {entry.installation?.usingEnvFallback ? "ENV" : "CONNECTED"}
              </span>
            )}
            {entry.comingSoon && (
              <span className="rounded border border-border px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground">SOON</span>
            )}
            <StabilityBadge stability={entry.stability} />
          </div>
          <div className="font-mono text-[11px] leading-relaxed text-muted-foreground">{entry.tagline}</div>
        </div>
      </button>
      <div className="flex flex-wrap gap-1">
        {entry.compatibleModules.slice(0, 3).map((m) => (
          <span key={m} className="rounded border border-border px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground">
            {MODULE_LABELS[m] || m}
          </span>
        ))}
      </div>
      <div className="mt-auto flex gap-2">
        <SecondaryBtn onClick={onOpen} className="!min-h-10 !text-[11px]">Details</SecondaryBtn>
        {!entry.comingSoon && !connected && (
          <PrimaryBtn onClick={onConnect} className="!min-h-10 !text-[11px]">Connect</PrimaryBtn>
        )}
        {connected && entry.installation?.health === "error" && (
          <span className="inline-flex items-center gap-1 font-mono text-[10px] text-red-400">
            <AlertTriangle className="size-3" /> Error
          </span>
        )}
      </div>
    </div>
  );
}
