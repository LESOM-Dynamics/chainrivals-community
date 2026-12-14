"use client";

/**
 * Compute page panel, Community edition: link this self-hosted install to a ChainRivals Cloud
 * workspace (Cloud Link). `@edition/ComputePanel` resolves to src/ee/edition-hooks/ComputePanel.tsx in Cloud.
 */
import { useCallback, useEffect, useState } from "react";
import { Cloud, Link2, Unlink } from "lucide-react";
import { authFetch } from "@/lib/authFetch";
import { useToast } from "@/contexts/ToastContext";
import { PrimaryBtn, SecondaryBtn } from "@/components/shared-ui";
import { cloudBaseUrl } from "@/lib/edition";

export interface ComputePanelProps {
  machines: Array<{ id: string; name: string }>;
  isAdmin: boolean;
  onChange: () => void;
  onOpenJob: (jobId: string) => void;
}

type Status = {
  linked: boolean;
  canManage: boolean;
  adminsConfigured: boolean;
  source?: "env" | "database";
  cloudUrl?: string;
  workspace?: { id: string; name: string };
  plan?: string;
  features?: { hostedWatchers: number; hostedMinutes: number; governance: boolean; networkFeed: boolean; investigator: boolean };
  usage?: { hostedWatchers: number; hostedMinutes: number };
  intel?: { contribute: boolean };
  error?: string;
};

function Feature({ on, children }: { on: boolean; children: React.ReactNode }) {
  return <li className={on ? "text-foreground" : "text-muted-foreground line-through"}>{children}</li>;
}

export default function ComputePanel({ onChange }: ComputePanelProps) {
  const show = useToast();
  const [status, setStatus] = useState<Status | null>(null);
  const [url, setUrl] = useState(cloudBaseUrl());
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (fresh = false) => {
    const r = await authFetch(`/api/cloud-connection${fresh ? "?fresh=1" : ""}`);
    if (r.ok) setStatus(await r.json());
  }, []);
  useEffect(() => void load(), [load]);

  const link = async () => {
    setBusy(true);
    try {
      const r = await authFetch("/api/cloud-connection", { method: "PUT", body: JSON.stringify({ cloudUrl: url, token }) });
      const out = await r.json();
      if (!r.ok) throw new Error(out.error || "Could not link this install.");
      show(`Linked to ${out.workspace?.name || "ChainRivals Cloud"}`, "success");
      setToken("");
      await load(true);
      onChange();
    } catch (e) {
      show((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  const unlink = async () => {
    if (!window.confirm("Unlink this install from ChainRivals Cloud? Always-on jobs keep running in Cloud until you cancel them there.")) return;
    const r = await authFetch("/api/cloud-connection", { method: "DELETE" });
    if (r.ok) {
      show("Unlinked", "success");
      await load();
      onChange();
    }
  };

  if (!status) return null;
  const input = "w-full rounded-md border border-border bg-transparent px-3 py-2 text-[13px] outline-none focus:border-primary";
  return (
    <section className="surface-card space-y-3 p-4 sm:p-5" aria-label="ChainRivals Cloud">
      <div className="flex items-center gap-2">
        <Cloud size={16} className="text-primary" />
        <h3 className="font-mono text-[11px] font-bold uppercase tracking-widest text-muted-foreground">ChainRivals Cloud</h3>
      </div>
      {status.linked ? (
        <div className="space-y-2 text-[13px]">
          <p>
            Linked to <b>{status.workspace?.name || "a Cloud workspace"}</b>
            {status.plan && <> on the <b className="capitalize">{status.plan}</b> plan</>} · <span className="text-muted-foreground">{status.cloudUrl}</span>
            {status.source === "env" && <span className="text-muted-foreground"> (set with CHAINRIVALS_CLOUD_LINK_TOKEN)</span>}
          </p>
          {status.error && <p className="text-red-500">{status.error}</p>}
          {status.features && (
            <ul className="grid gap-1 text-[12px] sm:grid-cols-2">
              <Feature on={status.features.hostedWatchers > 0}>
                Always-on hosted watchers: {status.usage?.hostedWatchers ?? 0}/{status.features.hostedWatchers} · {status.usage?.hostedMinutes ?? 0}/{status.features.hostedMinutes} min this month
              </Feature>
              <Feature on={status.features.networkFeed}>ChainRivals network intel feed in Threat Monitor</Feature>
              <Feature on={status.features.investigator}>Open Investigator cases from Threat Monitor alerts</Feature>
              <Feature on={Boolean(status.intel?.contribute)}>Contributing findings to the network feed (set in Cloud)</Feature>
            </ul>
          )}
          {status.canManage && status.source === "database" && (
            <SecondaryBtn onClick={() => void unlink()}><Unlink size={14} /> Unlink</SecondaryBtn>
          )}
        </div>
      ) : (
        <div className="space-y-3 text-[13px]">
          <p className="text-muted-foreground">
            Link this install to a ChainRivals Cloud workspace to run always-on watchers on hosted VMs (they keep running when your machines sleep), read the ChainRivals
            network intel feed, and open Investigator cases from your alerts. Your machines, secrets and data stay here; only what you send to Cloud goes there.
          </p>
          {status.canManage ? (
            <div className="grid gap-3 sm:grid-cols-[1fr_1.4fr_auto] sm:items-end">
              <label className="space-y-1 text-[12px] text-muted-foreground">Cloud address<input className={input} value={url} onChange={(e) => setUrl(e.target.value)} /></label>
              <label className="space-y-1 text-[12px] text-muted-foreground">Link token (Cloud → Compute → Cloud Link)
                <input className={`${input} font-mono`} value={token} onChange={(e) => setToken(e.target.value)} placeholder="crl_…" type="password" autoComplete="off" />
              </label>
              <PrimaryBtn onClick={() => void link()} disabled={busy || !token}><Link2 size={14} /> Link</PrimaryBtn>
            </div>
          ) : (
            <p className="text-[12px] text-muted-foreground">
              {status.adminsConfigured
                ? "Ask an admin of this install to link it."
                : "To link it, list the install's admins in CHAINRIVALS_ADMIN_EMAILS, or set CHAINRIVALS_CLOUD_LINK_TOKEN (and CHAINRIVALS_CLOUD_URL) on the server."}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
