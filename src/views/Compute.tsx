"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Copy, Cpu, Laptop, Pause, Play, Plus, Server, Square, Trash2, X, Terminal, Eye, Cloud } from "lucide-react";
import { authFetch } from "@/lib/authFetch";
import { useToast } from "@/contexts/ToastContext";
import { useAuth } from "@/contexts/AuthContext";
import { SectionHead, PrimaryBtn, SecondaryBtn, Spinner, EmptyState, Pill, DataCard } from "@/components/shared-ui";
import { addressWatchJob } from "@/lib/compute/presets";
import { cn } from "@/lib/utils";
// ChainRivals Cloud: plan, approvals, groups, policies, audit, network intel, Cloud Links.
// Self-hosted Community install: link this install to a ChainRivals Cloud workspace.
import ComputeEditionPanel from "@edition/ComputePanel";

type Backend = { id: string; available: boolean; isolation: string; egress?: string; note?: string };
type Machine = {
  id: string; name: string; kind: "desktop" | "server" | "hosted"; platform: string | null; arch: string | null; hostname: string | null;
  version: string | null; backends: Backend[]; activeBackend: string | null; state: string; stateMessage: string | null; online: boolean;
  capacity: number; running: number; egress: string | null; paused: boolean; allowAgentTasks: boolean; agentTaskApproval: "always" | "never";
  modules: string[]; lastSeenAt: string | null; createdAt: string;
};
type Job = {
  id: string; agentId: string | null; target?: "org" | "hosted" | "cloud"; kind: "session" | "command" | "watch"; name: string | null; module: string | null; status: string;
  spec: Record<string, any>; session: Record<string, any> | null; result: Record<string, any> | null; error: string | null;
  intervalSeconds: number | null; lastRunAt: string | null; runs: number; findings: number; createdVia: string; createdAt: string; finishedAt: string | null;
};
type Finding = { id: number; jobId: string; title: string; severity?: string; chain?: string; address?: string; txHash?: string; detail?: string; at: string };
type State = {
  orgId: string; role: string; machines: Machine[]; jobs: Job[]; watchers: Job[]; findings: Finding[];
  /** Always-on / hosted compute: the hosted pool (Cloud) or the linked Cloud workspace (self-hosted). */
  remote: Remote | null;
  edition: "cloud" | "community";
  downloads: { files: Record<string, string>; serverUrl: string | null };
};
type Remote = {
  kind: "hosted" | "cloud_link"; available: boolean; linked?: boolean; online?: number; workspace?: string; plan?: string; reason?: string; upgradeUrl?: string;
  usage?: { hostedWatchers: number; hostedWatchersLimit: number; hostedMinutes: number; hostedMinutesLimit: number };
};
type Pairing = { code: string; expiresAt: string; server: string; commands: { pair: string; unix: string; windows: string } };

const STATE_COLOR: Record<string, string> = { ready: "#22c55e", starting: "#f59e0b", paused: "#f59e0b", error: "#ef4444", offline: "#6b7280" };
const STATUS_COLOR: Record<string, string> = {
  succeeded: "#22c55e", running: "#3b82f6", queued: "#6b7280", awaiting_approval: "#f59e0b", failed: "#ef4444", denied: "#ef4444", cancelled: "#6b7280", paused: "#f59e0b",
};
const SEV_COLOR: Record<string, string> = { critical: "#ef4444", high: "#f97316", medium: "#f59e0b", low: "#3b82f6", info: "#6b7280" };
const MODULES = [
  { id: "watchtower", label: "Security Lab" },
  { id: "investigator", label: "Investigator" },
  { id: "agents", label: "AI agents" },
];
const OS_LABEL: Record<string, string> = { win32: "Windows", darwin: "macOS", linux: "Linux" };
const VM_LABEL: Record<string, string> = { wsl2: "WSL 2 VM", lima: "Lima VM", docker: "Docker", process: "No VM (dev)" };

function ago(iso: string | null): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

function Dot({ color }: { color: string }) {
  return <span className="inline-block size-2.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden />;
}

function Badge({ children, color }: { children: React.ReactNode; color?: string }) {
  return (
    <span className="inline-flex items-center rounded-md border border-border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide" style={color ? { color, borderColor: `${color}55`, background: `${color}12` } : undefined}>
      {children}
    </span>
  );
}

function CopyLine({ label, text }: { label: string; text: string }) {
  const show = useToast();
  return (
    <div className="space-y-1">
      <div className="font-mono text-[10px] font-bold uppercase tracking-widest text-muted-foreground">{label}</div>
      <div className="flex items-start gap-2 rounded-md border border-border bg-foreground/[0.03] p-2">
        <code className="min-w-0 flex-1 break-all font-mono text-[12px] text-foreground">{text}</code>
        <button type="button" aria-label={`Copy ${label}`} className="shrink-0 text-muted-foreground hover:text-foreground" onClick={() => { void navigator.clipboard.writeText(text); show("Copied", "success"); }}>
          <Copy size={14} />
        </button>
      </div>
    </div>
  );
}

function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label className={cn("flex cursor-pointer items-center justify-between gap-3 text-[13px]", disabled && "cursor-not-allowed opacity-50")}>
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="relative h-5 w-9 shrink-0 rounded-full transition-colors"
        style={{ background: checked ? "hsl(var(--primary))" : "hsl(var(--foreground) / 0.15)" }}
      >
        <span className="absolute top-0.5 size-4 rounded-full bg-white transition-all" style={{ left: checked ? 18 : 2 }} />
      </button>
    </label>
  );
}

/* ── Pair a machine ─────────────────────────────────────────────────── */

function PairPanel({ onClose, downloads }: { onClose: () => void; downloads: State["downloads"] }) {
  const show = useToast();
  const [kind, setKind] = useState<"desktop" | "server">("desktop");
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const create = async () => {
    setBusy(true);
    try {
      const r = await authFetch("/api/compute/pairings", { method: "POST", body: JSON.stringify({ kind }) });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error || "Could not create a code.");
      setPairing(body);
    } catch (e) {
      show((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  const left = pairing ? Math.max(0, Math.round((new Date(pairing.expiresAt).getTime() - now) / 1000)) : 0;
  return (
    <div className="surface-card space-y-4 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-base font-semibold">Pair a machine</h3>
          <p className="text-[13px] text-muted-foreground">
            The agent starts a VM on the machine (WSL 2 on Windows, Apple Virtualization on macOS, KVM or Docker+gVisor on Linux) and connects out to ChainRivals. Nothing connects in.
          </p>
        </div>
        <button type="button" aria-label="Close" onClick={onClose} className="text-muted-foreground hover:text-foreground"><X size={16} /></button>
      </div>
      {!pairing ? (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Pill active={kind === "desktop"} onClick={() => setKind("desktop")}><span className="inline-flex items-center gap-1.5"><Laptop size={12} /> My computer</span></Pill>
            <Pill active={kind === "server"} onClick={() => setKind("server")}><span className="inline-flex items-center gap-1.5"><Server size={12} /> A server / VPS</span></Pill>
          </div>
          <p className="text-[12px] text-muted-foreground">
            {kind === "desktop" ? "Runs in the background with a tray icon; you approve AI agent tasks on the machine." : "Runs as a system service with no tray; use the dashboard on the server or `chainrivals-agent approve`."}
          </p>
          <PrimaryBtn onClick={create} disabled={busy}>{busy ? <Spinner /> : <Plus size={14} />} Get a pairing code</PrimaryBtn>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="rounded-lg border border-border px-4 py-2 font-mono text-2xl font-bold tracking-[0.2em]">{pairing.code}</span>
            <span className="text-[12px] text-muted-foreground">{left > 0 ? `Expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} · one use` : "Expired — get a new code"}</span>
          </div>
          <CopyLine label="Windows (PowerShell)" text={pairing.commands.windows} />
          <CopyLine label="macOS / Linux" text={pairing.commands.unix} />
          <details className="text-[13px]">
            <summary className="cursor-pointer text-muted-foreground">Download the agent yourself</summary>
            <div className="mt-2 grid gap-1">
              {Object.entries(downloads.files).map(([k, url]) => (
                <a key={k} href={url} className="font-mono text-[12px] text-primary underline-offset-2 hover:underline">chainrivals-agent · {k}</a>
              ))}
              <div className="mt-2"><CopyLine label="Then run" text={pairing.commands.pair} /></div>
            </div>
          </details>
          <p className="text-[12px] text-muted-foreground">The machine appears below as soon as it pairs. The first start downloads its VM image and tools (a few minutes).</p>
        </div>
      )}
    </div>
  );
}

/* ── Machine card ───────────────────────────────────────────────────── */

function MachineCard({ m, canManage, onChange, onRemove }: { m: Machine; canManage: boolean; onChange: (patch: Record<string, unknown>) => void; onRemove: () => void }) {
  const state = m.online ? (m.paused ? "paused" : m.state) : "offline";
  const Icon = m.kind === "server" ? Server : m.kind === "hosted" ? Cloud : Laptop;
  const vm = m.backends.find((b) => b.id === m.activeBackend);
  return (
    <div className="surface-card space-y-3 p-4">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border border-border text-muted-foreground"><Icon size={18} /></span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Dot color={STATE_COLOR[state] || "#6b7280"} />
            <span className="truncate font-display text-[15px] font-semibold">{m.name}</span>
            <Badge>{state}</Badge>
          </div>
          <div className="mt-0.5 text-[12px] text-muted-foreground">
            {OS_LABEL[m.platform || ""] || m.platform || "?"} {m.arch} · agent {m.version || "?"} · seen {ago(m.lastSeenAt)}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {m.activeBackend && <Badge color="#6366f1">{VM_LABEL[m.activeBackend] || m.activeBackend}{vm && vm.isolation !== "vm" ? ` · ${vm.isolation}` : ""}</Badge>}
        <Badge color={m.egress === "dynamic" || m.egress === "static" ? "#22c55e" : "#f59e0b"}>egress {m.egress || "?"}</Badge>
        <Badge>{m.running}/{m.capacity} running</Badge>
      </div>
      {m.stateMessage && <p className={cn("text-[12px]", state === "error" ? "text-red-500" : "text-muted-foreground")}>{m.stateMessage}</p>}
      {canManage && (
        <div className="space-y-2 border-t border-border pt-3">
          <Toggle label="Take jobs" checked={!m.paused} onChange={(v) => onChange({ paused: !v })} />
          <Toggle label="Allow AI agent tasks" checked={m.allowAgentTasks} onChange={(v) => onChange({ allowAgentTasks: v })} />
          <Toggle label="Ask me before each agent task" checked={m.agentTaskApproval === "always"} disabled={!m.allowAgentTasks} onChange={(v) => onChange({ agentTaskApproval: v ? "always" : "never" })} />
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="mr-1 text-[12px] text-muted-foreground">Runs</span>
            {MODULES.map((mod) => (
              <Pill key={mod.id} active={m.modules.includes(mod.id)} onClick={() => onChange({ modules: m.modules.includes(mod.id) ? m.modules.filter((x) => x !== mod.id) : [...m.modules, mod.id] })}>
                {mod.label}
              </Pill>
            ))}
          </div>
          <div className="flex justify-end pt-1">
            <button type="button" onClick={onRemove} className="inline-flex items-center gap-1.5 text-[12px] text-red-500 hover:underline"><Trash2 size={13} /> Remove machine</button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Job detail ─────────────────────────────────────────────────────── */

function JobDrawer({ jobId, onClose }: { jobId: string; onClose: () => void }) {
  const [data, setData] = useState<{ job: Job; events: Array<{ id: number; type: string; data: Record<string, any>; created_at: string }> } | null>(null);
  useEffect(() => {
    let live = true;
    const load = async () => {
      const r = await authFetch(`/api/compute/jobs/${jobId}`);
      if (r.ok && live) setData(await r.json());
    };
    void load();
    const t = setInterval(load, 3000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [jobId]);
  const job = data?.job;
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onClick={onClose}>
      <div className="h-full w-full max-w-xl overflow-y-auto border-l border-border bg-background p-5" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="truncate font-display text-base font-semibold">{job?.name || "Job"}</h3>
            {job && <div className="mt-1 flex flex-wrap gap-1.5"><Badge>{job.kind}</Badge><Badge color={STATUS_COLOR[job.status]}>{job.status.replace("_", " ")}</Badge>{job.createdVia === "agent_api" && <Badge color="#a855f7">AI agent</Badge>}</div>}
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="text-muted-foreground hover:text-foreground"><X size={16} /></button>
        </div>
        {!job ? <Spinner /> : (
          <div className="space-y-4 text-[13px]">
            {job.spec?.command && <div><div className="mb-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">Command</div><pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-foreground/[0.04] p-3 font-mono text-[12px]">{job.spec.command}</pre></div>}
            {job.status === "awaiting_approval" && <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-[12px]">Waiting for approval on the machine (its tray icon or dashboard, or <code>chainrivals-agent approve {job.id}</code>).</p>}
            {job.error && <p className="text-red-500">{job.error}</p>}
            {job.session && <p className="text-muted-foreground">Sandbox in {VM_LABEL[job.session.backend] || job.session.backend} · egress {job.session.egressEnforcement}</p>}
            {job.result && (
              <div>
                <div className="mb-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">Result · exit {String(job.result.exitCode ?? "?")} · {Math.round(Number(job.result.durationMs || 0) / 100) / 10}s</div>
                <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-md bg-foreground/[0.04] p-3 font-mono text-[12px]">{String(job.result.stdout ?? job.result.tail ?? "")}{job.result.stderr ? `\n${job.result.stderr}` : ""}</pre>
              </div>
            )}
            <div>
              <div className="mb-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">Events</div>
              <ul className="space-y-1.5">
                {(data?.events || []).slice(-200).map((e) => (
                  <li key={e.id} className="flex gap-2">
                    <span className="w-16 shrink-0 font-mono text-[11px] text-muted-foreground">{new Date(e.created_at).toLocaleTimeString()}</span>
                    {e.type === "finding" ? (
                      <span><Badge color={SEV_COLOR[e.data.severity] || "#f59e0b"}>{e.data.severity}</Badge> {e.data.title}{e.data.detail ? <span className="text-muted-foreground"> — {e.data.detail}</span> : null}</span>
                    ) : e.type === "status" ? (
                      <span className="text-muted-foreground">{e.data.from} → {e.data.to}</span>
                    ) : (
                      <span className={e.data.level === "error" ? "text-red-500" : "text-muted-foreground"}>{e.data.message}</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ── New command / watcher ──────────────────────────────────────────── */

const HOSTED = "__hosted__";

function NewJob({ machines, remote, onCreated, onClose }: { machines: Machine[]; remote: Remote | null; onCreated: (id: string) => void; onClose: () => void }) {
  const show = useToast();
  const [mode, setMode] = useState<"command" | "watch" | "address">("command");
  const [machineId, setMachineId] = useState(machines.find((m) => m.online)?.id || (remote?.available ? HOSTED : ""));
  const hosted = machineId === HOSTED;
  const [name, setName] = useState("");
  const [command, setCommand] = useState("forge --version");
  const [hosts, setHosts] = useState("");
  const [secrets, setSecrets] = useState("");
  const [shares, setShares] = useState("");
  const [interval, setIntervalS] = useState(300);
  const [addresses, setAddresses] = useState("");
  const [rpcSecret, setRpcSecret] = useState("MAINNET_RPC_URL");
  const [monitors, setMonitors] = useState<Array<{ id: string; address: string; label: string | null; chain: string }>>([]);
  const [monitorId, setMonitorId] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void authFetch("/api/monitors").then(async (r) => (r.ok ? setMonitors((await r.json()).monitors || []) : undefined));
  }, []);
  const list = (s: string) => s.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
  const submit = async () => {
    setBusy(true);
    try {
      const sink = monitorId ? { type: "monitor", monitorId } : undefined;
      const target = hosted ? { hosted: true } : { machineId };
      const body =
        mode === "address"
          ? { ...addressWatchJob({ addresses: list(addresses), rpcSecret, intervalSeconds: interval, name: name || undefined }), ...target, sink }
          : {
              kind: mode === "watch" ? "watch" : "command",
              ...target,
              name: name || undefined,
              command,
              egress: list(hosts).length ? { mode: "allowlist", domains: list(hosts) } : { mode: "deny-all" },
              secretRefs: list(secrets),
              shareRefs: hosted ? [] : list(shares),
              intervalSeconds: mode === "watch" ? interval : undefined,
              sink: mode === "watch" ? sink : undefined,
            };
      const r = await authFetch("/api/compute/jobs", { method: "POST", body: JSON.stringify(body) });
      const out = await r.json();
      if (!r.ok) throw new Error(out.error || "Could not start it.");
      show(hosted ? (mode === "command" ? "Command sent to a hosted VM" : "Always-on watcher started on a hosted VM") : mode === "command" ? "Command sent to the machine" : "Watcher started", "success");
      onCreated(out.job.id);
    } catch (e) {
      show((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  const input = "w-full rounded-md border border-border bg-transparent px-3 py-2 text-[13px] outline-none focus:border-primary";
  return (
    <div className="surface-card space-y-3 p-4 sm:p-5">
      <div className="flex items-center justify-between">
        <div className="flex flex-wrap gap-2">
          <Pill active={mode === "command"} onClick={() => setMode("command")}>Run a command</Pill>
          <Pill active={mode === "watch"} onClick={() => setMode("watch")}>Custom watcher</Pill>
          <Pill active={mode === "address"} onClick={() => setMode("address")}>Watch addresses (local RPC)</Pill>
        </div>
        <button type="button" aria-label="Close" onClick={onClose} className="text-muted-foreground hover:text-foreground"><X size={16} /></button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-[12px] text-muted-foreground">Run on
          <select className={input} value={machineId} onChange={(e) => setMachineId(e.target.value)}>
            {machines.map((m) => <option key={m.id} value={m.id}>{m.name}{m.online ? "" : " (offline)"}</option>)}
            {remote && (
              <option value={HOSTED} disabled={!remote.available}>
                {remote.kind === "hosted" ? "ChainRivals hosted VM (always-on)" : `ChainRivals Cloud${remote.workspace ? ` · ${remote.workspace}` : ""} (always-on)`}
                {remote.available ? "" : " — not available"}
              </option>
            )}
          </select>
          {hosted && <span className="block text-[11px]">Runs on a VM ChainRivals hosts, even when your machines are off. Hosted VMs have their own RPC endpoints (e.g. MAINNET_RPC_URL); they can't read your machines' secrets or folders.</span>}
          {!hosted && remote && !remote.available && remote.reason && (
            <span className="block text-[11px]">Always-on: {remote.reason} {remote.upgradeUrl && <a className="text-primary underline" href={remote.upgradeUrl} target="_blank" rel="noreferrer">See plans</a>}</span>
          )}
        </label>
        <label className="space-y-1 text-[12px] text-muted-foreground">Name
          <input className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder={mode === "command" ? "Optional" : "e.g. Treasury outflows"} />
        </label>
      </div>
      {mode === "address" ? (
        <>
          <label className="block space-y-1 text-[12px] text-muted-foreground">Addresses to watch
            <textarea className={cn(input, "font-mono")} rows={3} value={addresses} onChange={(e) => setAddresses(e.target.value)} placeholder="0x… (one per line)" />
          </label>
          <label className="block space-y-1 text-[12px] text-muted-foreground">RPC secret on the machine
            <input className={cn(input, "font-mono")} value={rpcSecret} onChange={(e) => setRpcSecret(e.target.value)} />
            <span className="block">Set it once on the machine: <code>chainrivals-agent secrets set {rpcSecret || "NAME"}</code>. The URL stays there; only its host is opened for this watcher.</span>
          </label>
        </>
      ) : (
        <>
          <label className="block space-y-1 text-[12px] text-muted-foreground">Command (bash, in a fresh sandbox; print <code>::finding::{"{"}"title":…{"}"}</code> to report)
            <textarea className={cn(input, "font-mono")} rows={4} value={command} onChange={(e) => setCommand(e.target.value)} />
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-[12px] text-muted-foreground">Allowed hosts<input className={input} value={hosts} onChange={(e) => setHosts(e.target.value)} placeholder="none (no network)" /></label>
            <label className="space-y-1 text-[12px] text-muted-foreground">Machine secrets<input className={input} value={secrets} onChange={(e) => setSecrets(e.target.value)} placeholder="e.g. MAINNET_RPC_URL" /></label>
            <label className="space-y-1 text-[12px] text-muted-foreground">Shared folders<input className={input} value={shares} onChange={(e) => setShares(e.target.value)} placeholder="e.g. contracts" /></label>
          </div>
        </>
      )}
      {mode !== "command" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-[12px] text-muted-foreground">Every (seconds)
            <input className={input} type="number" min={30} value={interval} onChange={(e) => setIntervalS(Number(e.target.value))} />
          </label>
          <label className="space-y-1 text-[12px] text-muted-foreground">Also alert in Threat Monitor
            <select className={input} value={monitorId} onChange={(e) => setMonitorId(e.target.value)}>
              <option value="">No — findings stay here</option>
              {monitors.map((mo) => <option key={mo.id} value={mo.id}>{mo.label || mo.address} ({mo.chain})</option>)}
            </select>
          </label>
        </div>
      )}
      <PrimaryBtn onClick={submit} disabled={busy || !machineId}>{busy ? <Spinner /> : mode === "command" ? <Terminal size={14} /> : <Eye size={14} />} {mode === "command" ? "Run" : "Start watcher"}</PrimaryBtn>
    </div>
  );
}

/* ── Page ───────────────────────────────────────────────────────────── */

export default function Compute() {
  const { user } = useAuth();
  const show = useToast();
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pairOpen, setPairOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [openJob, setOpenJob] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await authFetch("/api/compute");
      const body = await r.json();
      if (!r.ok) throw new Error(body.error || "Could not load Compute.");
      setState(body);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    if (!user) return;
    void load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [user, load]);

  const isAdmin = state?.role === "owner" || state?.role === "admin";
  const patchMachine = async (id: string, patch: Record<string, unknown>) => {
    const r = await authFetch(`/api/compute/machines/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
    if (!r.ok) show((await r.json()).error || "Could not update the machine.", "error");
    void load();
  };
  const removeMachine = async (m: Machine) => {
    if (!window.confirm(`Remove “${m.name}”? Its token stops working and its jobs are cancelled. Run \`chainrivals-agent unpair\` on it too.`)) return;
    const r = await authFetch(`/api/compute/machines/${m.id}`, { method: "DELETE" });
    if (!r.ok) show((await r.json()).error || "Could not remove the machine.", "error");
    void load();
  };
  const jobAction = async (id: string, action: "cancel" | "pause" | "resume") => {
    const r = await authFetch(`/api/compute/jobs/${id}`, { method: "POST", body: JSON.stringify({ action }) });
    if (!r.ok) show((await r.json()).error || "Could not update the job.", "error");
    void load();
  };

  const machineName = useMemo(() => new Map((state?.machines || []).map((m) => [m.id, m.name])), [state]);
  const online = state?.machines.filter((m) => m.online).length ?? 0;

  if (!user) return <EmptyState title="Sign in to use Compute" description="Pair your own machines to run Security Lab sandboxes, Investigator replays, watchers and AI agent tasks in a local VM." />;

  return (
    <div className="space-y-6">
      <SectionHead
        title="Compute"
        sub="Run sandboxes, watchers and AI agent tasks in a VM on machines you pair — your computer or your servers — or always-on on ChainRivals-hosted VMs. Your files and keys stay on your machines."
        right={
          isAdmin ? (
            <>
              <SecondaryBtn onClick={() => setNewOpen((v) => !v)} disabled={!state?.machines.length && !state?.remote?.available}><Terminal size={14} /> Run / watch</SecondaryBtn>
              <PrimaryBtn onClick={() => setPairOpen((v) => !v)}><Plus size={14} /> Pair a machine</PrimaryBtn>
            </>
          ) : undefined
        }
      />
      {error && <p className="text-[13px] text-red-500">{error}</p>}
      {!state && !error && <Spinner />}
      {state && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <DataCard label="Machines online" value={`${online}/${state.machines.length}`} icon={<Cpu />} />
            <DataCard label="Watchers" value={state.watchers.filter((w) => w.status === "running" || w.status === "queued").length} icon={<Eye />} />
            <DataCard label="Findings" value={state.findings.length} icon={<Terminal />} />
            <DataCard
              label="Always-on (hosted)"
              value={state.remote?.usage && state.remote.available ? `${state.remote.usage.hostedWatchers}/${state.remote.usage.hostedWatchersLimit}` : state.remote?.available ? "on" : "—"}
              sub={
                state.remote?.available
                  ? `watchers · ${state.remote.usage ? `${state.remote.usage.hostedMinutes}/${state.remote.usage.hostedMinutesLimit} min this month` : "available"}`
                  : state.remote?.kind === "cloud_link" && !state.remote.linked
                    ? "link to ChainRivals Cloud"
                    : "not in your plan"
              }
              icon={<Cloud />}
            />
          </div>
          {pairOpen && <PairPanel onClose={() => setPairOpen(false)} downloads={state.downloads} />}
          {newOpen && (state.machines.length > 0 || state.remote?.available) && (
            <NewJob machines={state.machines} remote={state.remote} onClose={() => setNewOpen(false)} onCreated={(id) => { setNewOpen(false); setOpenJob(id); void load(); }} />
          )}

          <section className="space-y-3">
            <h3 className="font-mono text-[11px] font-bold uppercase tracking-widest text-muted-foreground">Machines</h3>
            {state.machines.length === 0 ? (
              <EmptyState
                title="No machines yet"
                description="Pair your computer or a server. ChainRivals then runs Security Lab PoCs, Investigator replays, watchers and agent tasks there, in a VM."
                action={isAdmin ? <PrimaryBtn onClick={() => setPairOpen(true)}><Plus size={14} /> Pair a machine</PrimaryBtn> : undefined}
              />
            ) : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {state.machines.map((m) => (
                  <MachineCard key={m.id} m={m} canManage={isAdmin} onChange={(p) => void patchMachine(m.id, p)} onRemove={() => void removeMachine(m)} />
                ))}
              </div>
            )}
          </section>

          {state.watchers.length > 0 && (
            <section className="space-y-3">
              <h3 className="font-mono text-[11px] font-bold uppercase tracking-widest text-muted-foreground">Watchers</h3>
              <div className="surface-card divide-y divide-border">
                {state.watchers.map((w) => (
                  <div key={w.id} className="flex flex-wrap items-center gap-3 p-3 text-[13px]">
                    <Dot color={STATUS_COLOR[w.status] || "#6b7280"} />
                    <button type="button" className="min-w-0 flex-1 truncate text-left font-semibold hover:underline" onClick={() => setOpenJob(w.id)}>{w.name || "Watcher"}</button>
                    <span className="text-muted-foreground">{w.target === "hosted" ? "hosted VM (always-on)" : w.target === "cloud" ? "ChainRivals Cloud (always-on)" : w.agentId ? machineName.get(w.agentId) || "machine" : "any machine"} · every {w.intervalSeconds}s · {w.runs} runs · {w.findings} findings · last {ago(w.lastRunAt)}</span>
                    {isAdmin && (
                      <span className="flex gap-2">
                        {w.status === "paused" ? (
                          <button type="button" aria-label="Resume" onClick={() => void jobAction(w.id, "resume")}><Play size={14} /></button>
                        ) : (
                          <button type="button" aria-label="Pause" onClick={() => void jobAction(w.id, "pause")}><Pause size={14} /></button>
                        )}
                        <button type="button" aria-label="Stop" className="text-red-500" onClick={() => void jobAction(w.id, "cancel")}><Square size={14} /></button>
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {state.findings.length > 0 && (
            <section className="space-y-3">
              <h3 className="font-mono text-[11px] font-bold uppercase tracking-widest text-muted-foreground">Findings from your machines</h3>
              <div className="surface-card divide-y divide-border">
                {state.findings.slice(0, 15).map((f) => (
                  <button type="button" key={f.id} onClick={() => setOpenJob(f.jobId)} className="flex w-full flex-wrap items-center gap-2 p-3 text-left text-[13px] hover:bg-foreground/[0.02]">
                    <Badge color={SEV_COLOR[f.severity || "medium"]}>{f.severity || "medium"}</Badge>
                    <span className="min-w-0 flex-1 truncate">{f.title}</span>
                    {f.txHash && <code className="font-mono text-[11px] text-muted-foreground">{f.txHash.slice(0, 12)}…</code>}
                    <span className="text-[12px] text-muted-foreground">{ago(f.at)}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          <section className="space-y-3">
            <h3 className="font-mono text-[11px] font-bold uppercase tracking-widest text-muted-foreground">Recent jobs</h3>
            {state.jobs.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">No jobs yet. Security Lab and Investigator use your machines automatically when they are online; you can also run a command above.</p>
            ) : (
              <div className="surface-card overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground"><th className="p-3">Job</th><th className="p-3">From</th><th className="p-3">Machine</th><th className="p-3">Status</th><th className="p-3">When</th><th /></tr></thead>
                  <tbody className="divide-y divide-border">
                    {state.jobs.map((j) => (
                      <tr key={j.id}>
                        <td className="max-w-[260px] truncate p-3"><button type="button" className="hover:underline" onClick={() => setOpenJob(j.id)}>{j.name || j.kind}</button></td>
                        <td className="p-3 text-muted-foreground">{j.createdVia === "sandbox" ? (j.module === "investigator" ? "Investigator" : "Security Lab") : j.createdVia === "agent_api" ? "AI agent" : j.createdVia === "cloud_link" ? "Linked install" : "You"}</td>
                        <td className="p-3 text-muted-foreground">{j.target === "hosted" ? "Hosted VM" : j.target === "cloud" ? "ChainRivals Cloud" : j.agentId ? machineName.get(j.agentId) || "—" : "—"}</td>
                        <td className="p-3"><span className="inline-flex items-center gap-1.5"><Dot color={STATUS_COLOR[j.status] || "#6b7280"} />{j.status.replace("_", " ")}</span></td>
                        <td className="p-3 text-muted-foreground">{ago(j.createdAt)}</td>
                        <td className="p-3 text-right">{["queued", "running", "awaiting_approval"].includes(j.status) && isAdmin && <button type="button" className="text-[12px] text-red-500 hover:underline" onClick={() => void jobAction(j.id, "cancel")}>Cancel</button>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <ComputeEditionPanel machines={state.machines.map((m) => ({ id: m.id, name: m.name }))} isAdmin={isAdmin} onChange={() => void load()} onOpenJob={setOpenJob} />
        </>
      )}
      {openJob && <JobDrawer jobId={openJob} onClose={() => setOpenJob(null)} />}
    </div>
  );
}
