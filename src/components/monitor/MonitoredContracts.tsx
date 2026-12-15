"use client";

import { useCallback, useEffect, useState } from "react";
import { Eye, Trash2 } from "lucide-react";
import { authFetch } from "@/lib/authFetch";
import { CHAINS } from "@/lib/constants";
import { useAuth } from "@/contexts/AuthContext";
import { useUsage } from "@/hooks/use-usage";
import { SevBadge } from "@/components/shared-ui";
import { agoStr } from "@/lib/helpers";

interface MonitorAlert {
  alert_id: string;
  severity: string | null;
  alert_type: string | null;
  message: string | null;
  tx_hash: string | null;
  created_at: string;
}
interface Monitor {
  id: string;
  chain: string;
  address: string;
  label: string | null;
  last_alert_at: string | null;
  stream_seen_at?: string | null;
  last_block?: number | null;
  alerts: MonitorAlert[];
}

/**
 * Contracts this account watches. Counted against the plan's monitor limit; the
 * scheduled sweep matches Threat Monitor alerts to these addresses and notifies the
 * account's own connected channels.
 */
export function MonitoredContracts() {
  const { isAnonymous, openAuthDialog } = useAuth();
  const { refresh } = useUsage();
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [limit, setLimit] = useState<number | null>(null);
  const [chain, setChain] = useState(CHAINS[0]?.id ?? "ethereum");
  const [address, setAddress] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (isAnonymous) return;
    const res = await authFetch("/api/monitors");
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setMonitors(data.monitors ?? []);
      setLimit(data.limit ?? null);
    }
  }, [isAnonymous]);

  useEffect(() => {
    load();
  }, [load]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (isAnonymous) return openAuthDialog("signin");
    setBusy(true);
    setError("");
    const res = await authFetch("/api/monitors", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chain, address, label }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(data.error || "Could not add the contract.");
    setAddress("");
    setLabel("");
    await load();
    refresh();
  }

  async function remove(id: string) {
    await authFetch(`/api/monitors/${id}`, { method: "DELETE" });
    await load();
    refresh();
  }

  return (
    <section className="mb-8 rounded-xl border border-border bg-card p-4 sm:p-5" aria-labelledby="monitored-contracts-title">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="monitored-contracts-title" className="flex items-center gap-2 font-display text-base text-foreground">
          <Eye className="size-4 text-primary" aria-hidden /> Monitored contracts
        </h3>
        {!isAnonymous && limit !== null && (
          <span className="font-mono text-[11px] text-muted-foreground">
            {monitors.length}/{limit} used ·{" "}
            <a href="/pricing" className="text-primary underline underline-offset-2">plans</a>
          </span>
        )}
      </div>
      <p className="mb-3 text-[12px] text-muted-foreground">
        Alerts from the Threat Monitor feed that mention one of these addresses are saved here and sent to your connected channels (Slack,
        Telegram, PagerDuty…).
      </p>

      <form onSubmit={add} className="mb-4 flex flex-col gap-2 sm:flex-row">
        <select
          aria-label="Chain"
          value={chain}
          onChange={(e) => setChain(e.target.value)}
          className="min-h-10 rounded-lg border border-border bg-background px-2 font-mono text-[12px] text-foreground"
        >
          {CHAINS.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        <input
          aria-label="Contract address"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="Contract or program address"
          className="min-h-10 flex-1 rounded-lg border border-border bg-background px-3 font-mono text-[12px] text-foreground"
        />
        <input
          aria-label="Label (optional)"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Label (optional)"
          className="min-h-10 rounded-lg border border-border bg-background px-3 font-mono text-[12px] text-foreground sm:w-44"
        />
        <button
          type="submit"
          disabled={busy || (!isAnonymous && !address.trim())}
          className="min-h-10 rounded-lg bg-primary px-4 font-mono text-[11px] font-bold uppercase tracking-wider text-primary-foreground disabled:opacity-60"
        >
          {isAnonymous ? "Sign in to monitor" : busy ? "Adding…" : "Monitor"}
        </button>
      </form>
      {error && (
        <p className="mb-3 font-mono text-[11px] text-red-400">
          {error} {/upgrade/i.test(error) && <a href="/pricing" className="underline">See plans</a>}
        </p>
      )}

      {monitors.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {monitors.map((m) => (
            <li key={m.id} className="px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-mono text-[12px] text-foreground">{m.label || m.address}</div>
                  <div className="truncate font-mono text-[10px] text-muted-foreground">
                    {CHAINS.find((c) => c.id === m.chain)?.name || m.chain} · {m.address}
                    {m.last_alert_at ? ` · last alert ${agoStr(m.last_alert_at)}` : " · no alerts"}
                    {m.stream_seen_at && Date.now() - new Date(m.stream_seen_at).getTime() < 3 * 60_000
                      ? " · live stream"
                      : m.last_block != null
                        ? ` · chain events read to block ${Number(m.last_block).toLocaleString()}`
                        : ""}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => remove(m.id)}
                  aria-label={`Stop monitoring ${m.label || m.address}`}
                  className="rounded p-1.5 text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                >
                  <Trash2 className="size-3.5" aria-hidden />
                </button>
              </div>
              {m.alerts.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {m.alerts.slice(0, 3).map((a) => (
                    <li key={a.alert_id} className="flex items-start gap-2 text-[11px] text-muted-foreground">
                      <SevBadge sev={a.severity || "info"} />
                      <span className="min-w-0 flex-1 truncate">{a.alert_type}: {a.message}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
