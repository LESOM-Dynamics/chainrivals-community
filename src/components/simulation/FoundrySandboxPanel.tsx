"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Box, CheckCircle2, ShieldAlert, ShieldCheck, Hash, AlertTriangle } from "lucide-react";
import { authFetch } from "@/lib/authFetch";
import { useToast } from "@/contexts/ToastContext";
import { PrimaryBtn, SecondaryBtn, Spinner, TextInput } from "@/components/shared-ui";
import { cn } from "@/lib/utils";

type Template = { id: string; label: string; description: string; fields: string[] };
type Provider = { providerId: string; name: string; source: "connector" | "env" };
type Status = { configured: boolean; providers: Provider[]; templates: Template[]; attacker: string; disclaimer: string; signedIn: boolean };

const OUTCOME_STYLE: Record<string, { label: string; cls: string }> = {
  vulnerable: { label: "Reproduced — vulnerable", cls: "border-red-500/40 bg-red-500/[0.08] text-red-400" },
  not_reproduced: { label: "Not reproduced", cls: "border-emerald-500/40 bg-emerald-500/[0.08] text-emerald-400" },
  replayed: { label: "Replayed", cls: "border-sky-500/40 bg-sky-500/[0.08] text-sky-400" },
  inconclusive: { label: "Inconclusive", cls: "border-amber-400/40 bg-amber-400/[0.08] text-amber-400" },
  error: { label: "Error", cls: "border-border bg-foreground/[0.03] text-muted-foreground" },
};

const CUSTOM_EXAMPLE = `// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.20;
import "forge-std/Test.sol";

interface ITarget { function owner() external view returns (address); }

contract HarnessTest is Test {
    address constant TARGET = 0x0000000000000000000000000000000000000000;
    address attacker = makeAddr("attacker");

    /// PASS means the exploit works.
    function test_exploit() public {
        vm.startPrank(attacker);
        // ... your PoC ...
        vm.stopPrank();
        assertEq(ITarget(TARGET).owner(), attacker, "ownership not taken");
    }
}
`;

function Label({ children }: { children: React.ReactNode }) {
  return <div className="mb-1.5 font-mono text-[10px] font-bold uppercase tracking-widest text-primary">{children}</div>;
}

/** Security Lab Step 3: run a Foundry PoC inside an isolated sandbox provider. */
export function FoundrySandboxPanel({ chainId, address }: { chainId: string; address: string }) {
  const toast = useToast();
  const [status, setStatus] = useState<Status | null>(null);
  const [providerId, setProviderId] = useState("");
  const [template, setTemplate] = useState("unprotected_call");
  const [signature, setSignature] = useState("");
  const [args, setArgs] = useState("");
  const [value, setValue] = useState("0");
  const [tokens, setTokens] = useState("");
  const [txHash, setTxHash] = useState("");
  const [watch, setWatch] = useState("");
  const [forkBlock, setForkBlock] = useState("");
  const [source, setSource] = useState(CUSTOM_EXAMPLE);
  const [authorized, setAuthorized] = useState(false);
  const [confidential, setConfidential] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [smoke, setSmoke] = useState<any>(null);
  const [smokeBusy, setSmokeBusy] = useState(false);

  async function testProvider() {
    setSmokeBusy(true);
    setSmoke(null);
    try {
      const res = await authFetch("/api/sandbox/smoke", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId: providerId || undefined }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `Smoke test failed (HTTP ${res.status}).`);
      setSmoke(data);
      toast(data.ok ? `${data.providerName} passed the sandbox check.` : `${data.providerName} failed a sandbox check step.`, data.ok ? "success" : "error");
    } catch (e: any) {
      toast(e?.message || "Smoke test failed.", "error");
    } finally {
      setSmokeBusy(false);
    }
  }

  useEffect(() => {
    authFetch("/api/simulation/foundry")
      .then((r) => r.json())
      .then((s: Status) => {
        setStatus(s);
        if (s.providers?.[0]) setProviderId(s.providers[0].providerId);
      })
      .catch(() => setStatus(null));
  }, []);

  const tpl = useMemo(() => status?.templates.find((t) => t.id === template), [status, template]);
  const list = (s: string) => s.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);

  async function run() {
    const params: Record<string, unknown> = {};
    if (template === "unprotected_call" || template === "value_extraction") {
      params.target = address.trim();
      params.signature = signature.trim();
      params.args = args.trim() ? args.split(",").map((a) => a.trim()) : [];
      if (template === "value_extraction") {
        params.value = value.trim() || "0";
        params.tokens = list(tokens);
      }
    }
    if (template === "tx_replay") {
      params.txHash = txHash.trim();
      params.watch = list(watch);
    }
    setBusy(true);
    setResult(null);
    try {
      const res = await authFetch("/api/simulation/foundry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chainId,
          template,
          params,
          source: template === "custom" ? source : undefined,
          forkBlock: forkBlock.trim() || undefined,
          providerId: providerId || undefined,
          dataClass: template === "custom" || confidential ? "confidential" : "public",
          authorized,
        }),
      });
      const data = await res.json();
      if (!res.ok && !data?.runId) throw new Error(data?.error || `Sandbox run failed (HTTP ${res.status}).`);
      setResult(data);
      if (data.error) toast(data.error, "error");
    } catch (e: any) {
      toast(e?.message || "Sandbox run failed.", "error");
    } finally {
      setBusy(false);
    }
  }

  if (!status) return null;

  return (
    <section className="surface-card mt-6 p-5 lg:p-[22px]" data-tour="lab-sandbox">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 font-display text-base font-bold text-foreground">
            <Box className="size-4 text-primary" aria-hidden /> Step 3 · Foundry PoC in an isolated sandbox
          </div>
          <p className="mt-1 font-mono text-[11px] leading-relaxed text-muted-foreground">
            AI findings, proven on a fork. Runs forge-std tests in a disposable sandbox; egress is locked to a read-only RPC relay before your code runs.
          </p>
        </div>
        {status.providers.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
          <select
            value={providerId}
            onChange={(e) => setProviderId(e.target.value)}
            className="min-h-10 rounded-lg border border-border bg-foreground/[0.03] px-3 font-mono text-[11px] text-foreground"
            aria-label="Sandbox provider"
          >
            {status.providers.map((p) => (
              <option key={p.providerId} value={p.providerId}>
                {p.name}{p.source === "env" ? " (env)" : ""}
              </option>
            ))}
          </select>
          <SecondaryBtn onClick={testProvider} disabled={smokeBusy}>
            {smokeBusy ? "Testing…" : "Test sandbox"}
          </SecondaryBtn>
          </div>
        )}
      </div>

      {smoke && (
        <div className="mb-4 rounded-lg border border-border bg-foreground/[0.02] p-3">
          <div className="mb-2 font-mono text-[11px] font-bold uppercase tracking-wider">
            {smoke.ok ? "✓" : "✗"} {smoke.providerName} · egress {smoke.egressEnforcement}
            {smoke.forgeVersion ? ` · ${smoke.forgeVersion}` : ""} · {Math.round(smoke.totalMs / 1000)}s
            {smoke.reusedWarmSandbox ? " · warm" : ""}
          </div>
          <ul className="space-y-0.5 font-mono text-[11px]">
            {smoke.steps.map((st: any) => (
              <li key={st.id} className={st.status === "fail" ? "text-red-400" : st.status === "skip" ? "text-muted-foreground" : "text-foreground"}>
                {st.status === "pass" ? "✓" : st.status === "fail" ? "✗" : "–"} {st.label}
                {st.ms ? ` (${(st.ms / 1000).toFixed(1)}s)` : ""}
                {st.detail ? <span className="text-muted-foreground"> — {String(st.detail).slice(0, 300)}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      )}

      {!status.configured ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-foreground/[0.02] px-4 py-3">
          <span className="font-mono text-[11px] text-muted-foreground">
            No sandbox provider connected. Connect Vercel Sandbox, E2B, Daytona, Locci Box, Railway or your own ChainRivals Runner and grant it to WatchTower.
          </span>
          <Link href="/connectors?provider=vercel_sandbox">
            <SecondaryBtn>Connect a sandbox</SecondaryBtn>
          </Link>
        </div>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap gap-2">
            {status.templates.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTemplate(t.id)}
                className={cn(
                  "rounded-md border px-3 py-1.5 font-mono text-[11px] font-semibold transition-colors",
                  template === t.id ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
          {tpl && <p className="mb-4 font-mono text-[11px] leading-relaxed text-muted-foreground">{tpl.description}</p>}

          <div className="grid gap-3 sm:grid-cols-2">
            {(template === "unprotected_call" || template === "value_extraction") && (
              <>
                <div>
                  <Label>Function signature</Label>
                  <TextInput value={signature} onChange={(e) => setSignature(e.target.value)} placeholder="setOwner(address)" />
                </div>
                <div>
                  <Label>Arguments (comma-separated, ATTACKER = attacker)</Label>
                  <TextInput value={args} onChange={(e) => setArgs(e.target.value)} placeholder="ATTACKER" />
                </div>
              </>
            )}
            {template === "value_extraction" && (
              <>
                <div>
                  <Label>Call value (wei)</Label>
                  <TextInput value={value} onChange={(e) => setValue(e.target.value)} placeholder="0" />
                </div>
                <div>
                  <Label>ERC-20s to measure (optional)</Label>
                  <TextInput value={tokens} onChange={(e) => setTokens(e.target.value)} placeholder="0xA0b8…, 0xdAC1…" />
                </div>
              </>
            )}
            {template === "tx_replay" && (
              <>
                <div>
                  <Label>Exploit transaction hash</Label>
                  <TextInput value={txHash} onChange={(e) => setTxHash(e.target.value)} placeholder="0x…" />
                </div>
                <div>
                  <Label>Addresses to watch (optional)</Label>
                  <TextInput value={watch} onChange={(e) => setWatch(e.target.value)} placeholder="attacker, victim pool…" />
                </div>
              </>
            )}
            {template !== "tx_replay" && (
              <div>
                <Label>Fork block (optional, default latest)</Label>
                <TextInput value={forkBlock} onChange={(e) => setForkBlock(e.target.value)} placeholder="e.g. 21000000" />
              </div>
            )}
          </div>

          {template === "custom" && (
            <div className="mt-3">
              <Label>forge-std test (only forge-std imports; ffi and filesystem cheatcodes are disabled)</Label>
              <textarea
                value={source}
                onChange={(e) => setSource(e.target.value)}
                spellCheck={false}
                rows={16}
                className="w-full rounded-lg border border-border bg-foreground/[0.03] p-3 font-mono text-[12px] leading-relaxed text-foreground focus-visible:border-primary focus-visible:outline-none"
              />
            </div>
          )}

          {(template === "unprotected_call" || template === "value_extraction") && !address.trim() && (
            <p className="mt-2 font-mono text-[11px] text-amber-400">Enter the target contract address in the Target box above.</p>
          )}

          <label className="mt-4 flex items-start gap-2 font-mono text-[11px] text-foreground">
            <input
              type="checkbox"
              checked={template === "custom" || confidential}
              disabled={template === "custom"}
              onChange={(e) => setConfidential(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              This code or contract isn't public (confidential).{" "}
              <span className="text-muted-foreground">
                {template === "custom"
                  ? "Custom source is always confidential: it only runs on a sandbox that blocks outbound traffic."
                  : "Confidential runs only use sandboxes that block outbound traffic, so nothing can be sent out."}
              </span>
            </span>
          </label>

          <label className="mt-3 flex items-start gap-2 font-mono text-[11px] text-foreground">
            <input type="checkbox" checked={authorized} onChange={(e) => setAuthorized(e.target.checked)} className="mt-0.5" />
            I am authorized to test this contract. The run uses a fork only and never broadcasts.
          </label>

          <div className="mt-4">
            <PrimaryBtn onClick={run} disabled={busy || !authorized}>
              {busy ? <Spinner size={14} /> : <Box className="size-3.5" aria-hidden />}
              {busy ? "Running in sandbox… (1–3 min)" : "Run PoC in sandbox"}
            </PrimaryBtn>
          </div>
        </>
      )}

      {result && <FoundryResult result={result} />}
    </section>
  );
}

function FoundryResult({ result }: { result: any }) {
  const style = OUTCOME_STYLE[result.outcome] || OUTCOME_STYLE.error;
  return (
    <div className="mt-5 border-t border-border pt-4">
      <div className={cn("mb-3 inline-flex items-center gap-2 rounded-md border px-3 py-1.5 font-mono text-[11px] font-bold uppercase tracking-wider", style.cls)}>
        {result.outcome === "vulnerable" ? <ShieldAlert className="size-3.5" /> : <ShieldCheck className="size-3.5" />}
        {style.label}
      </div>
      {result.error && (
        <div className="mb-3 flex items-start gap-2 font-mono text-[11px] text-amber-400">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> {result.error}
        </div>
      )}

      <div className="mb-3 grid gap-1 font-mono text-[11px] text-muted-foreground sm:grid-cols-2">
        <div>Provider: <span className="text-foreground">{result.provider?.name}</span></div>
        <div>Forge: <span className="text-foreground">{result.forgeVersion || "—"}</span></div>
        <div>Fork block: <span className="text-foreground">{result.forkBlock || (result.template === "tx_replay" ? "at tx" : "latest")}</span></div>
        <div>RPC: <span className="text-foreground">{result.isolation?.rpcMode || "—"}</span></div>
        <div>Egress during run: <span className="text-foreground">{result.isolation?.runEgress || "—"}</span></div>
        <div>Data: <span className="text-foreground">{result.isolation?.dataClass || "—"}</span></div>
        <div>Timing: <span className="text-foreground">setup {Math.round((result.timings?.setupMs || 0) / 1000)}s · test {Math.round((result.timings?.testMs || 0) / 1000)}s</span></div>
      </div>

      {result.tests?.map((t: any) => (
        <div key={`${t.contract}:${t.name}`} className="mb-3 rounded-lg border border-border p-3">
          <div className="mb-1 flex flex-wrap items-center gap-2 font-mono text-[12px] text-foreground">
            {t.status === "Success" ? <CheckCircle2 className="size-3.5 text-emerald-400" /> : <AlertTriangle className="size-3.5 text-amber-400" />}
            {t.name} <span className="text-muted-foreground">· {t.status}{t.gasUsed != null ? ` · gas ${t.gasUsed}` : ""}</span>
          </div>
          {t.reason && <div className="mb-1 font-mono text-[11px] text-amber-400">{t.reason}</div>}
          {t.logs?.length > 0 && (
            <pre className="mb-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-foreground/[0.03] p-2 font-mono text-[11px] text-foreground">{t.logs.join("\n")}</pre>
          )}
          {t.trace?.length > 0 && (
            <details>
              <summary className="cursor-pointer font-mono text-[10px] uppercase tracking-widest text-primary">Call trace</summary>
              <pre className="mt-1 max-h-64 overflow-auto whitespace-pre rounded bg-foreground/[0.03] p-2 font-mono text-[10.5px] text-foreground">{t.trace.join("\n")}</pre>
            </details>
          )}
        </div>
      ))}

      {(result.compileOutput || result.stderrTail) && (
        <details className="mb-3">
          <summary className="cursor-pointer font-mono text-[10px] uppercase tracking-widest text-primary">Compiler / stderr output</summary>
          <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-foreground/[0.03] p-2 font-mono text-[10.5px] text-muted-foreground">
            {[result.compileOutput, result.stderrTail].filter(Boolean).join("\n\n")}
          </pre>
        </details>
      )}

      {result.notes?.map((n: string, i: number) => (
        <div key={i} className="mb-1 font-mono text-[11px] leading-relaxed text-muted-foreground">{n}</div>
      ))}
      {result.evidenceHash && (
        <div className="mt-2 flex items-center gap-1.5 break-all font-mono text-[10px] text-muted-foreground">
          <Hash className="size-3 shrink-0" /> evidence sha256 {result.evidenceHash} · run {result.runId}
        </div>
      )}
      <p className="mt-2 font-mono text-[10px] text-muted-foreground">{result.disclaimer}</p>
    </div>
  );
}
