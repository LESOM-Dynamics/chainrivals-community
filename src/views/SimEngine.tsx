import { useState, useEffect, useRef, useMemo } from "react";
import {
  Brain,
  Shield,
  Check,
  ChevronRight,
  AlertTriangle,
  X,
  RotateCcw,
  FlaskConical,
} from "lucide-react";
import { SIM_STEPS, type AttackVector } from "@/lib/constants";
import { getAdapter, CHAINS_BY_ID } from "@/adapters/registry";
import type { EcosystemId } from "@/adapters/types";
import { EcosystemChainPicker } from "@/components/EcosystemChainPicker";
import { short } from "@/lib/helpers";
import { getForkSimStatus, runForkSimulation, runHypothesisEngine } from "@/lib/api";
import { focusForVector, isEvmForkVector } from "@/lib/simulation/vectorFocus";
import { sg, ss } from "@/lib/storage";
import { useToast } from "@/contexts/ToastContext";
import { useUsage } from "@/hooks/use-usage";
import {
  Spinner,
  SectionHead,
  TextInput,
  PrimaryBtn,
  SecondaryBtn,
  Tag,
  EmptyState,
  DataCard,
} from "@/components/shared-ui";
import { UpgradeLimitModal } from "@/components/auth/UpgradeLimitModal";
import { FoundrySandboxPanel } from "@/components/simulation/FoundrySandboxPanel";
import { colors } from "@/design-system/tokens";
import { cn } from "@/lib/utils";

const SEVERITY_COLOR: Record<string, string> = {
  critical: "#ef4444",
  high: "#f97316",
  medium: "#eab308",
  low: "#60a5fa",
  info: "#9ca3af",
};

const OUTCOME_COLOR: Record<string, string> = {
  vulnerable: "#ef4444",
  not_reproduced: "#22c55e",
  inconclusive: "#eab308",
  error: "#ef4444",
};

const SEVERITY_RANK: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };

function topSeverity(hypotheses: any[]): string {
  return hypotheses.reduce(
    (worst, h) =>
      (SEVERITY_RANK[h.severityIfConfirmed] ?? 0) > (SEVERITY_RANK[worst] ?? 0) ? h.severityIfConfirmed : worst,
    "info",
  );
}

function pct(n: number): number {
  return Math.round((Number(n) || 0) * 100);
}

type LabPhase = "idle" | "reviewing" | "reviewed" | "error";

export default function SimEngine() {
  const toast = useToast();
  const { canRunAiAnalysis, recordAiAnalysis } = useUsage();
  const [upgradeLimitOpen, setUpgradeLimitOpen] = useState(false);
  const [address, setAddress] = useState("");
  const [ecosystem, setEcosystem] = useState<EcosystemId>("evm");
  const [chainId, setChainId] = useState("1");
  const [vector, setVector] = useState<AttackVector | null>(null);
  const [params, setParams] = useState<Record<string, string>>({});
  const [phase, setPhase] = useState<LabPhase>("idle");
  const [stepIdx, setStepIdx] = useState(0);
  const [stepMsg, setStepMsg] = useState("");
  const [result, setResult] = useState<any>(null);
  const [simResult, setSimResult] = useState<any>(null);
  const [errMsg, setErrMsg] = useState("");
  const [history, setHistory] = useState<any[]>([]);
  const [panel, setPanel] = useState("hypotheses");
  const [forkConfigured, setForkConfigured] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const [simBusy, setSimBusy] = useState(false);
  const resultsRef = useRef<HTMLDivElement>(null);

  const adapter = useMemo(() => getAdapter(ecosystem), [ecosystem]);
  const attackVectors = useMemo(() => adapter.attackVectors(), [adapter]);
  const chainName = CHAINS_BY_ID[chainId]?.name || adapter.chains[0]?.name || chainId;
  const isEvm = ecosystem === "evm";

  useEffect(() => {
    sg("sim_history_v2").then((h) => setHistory((h as any[]) || []));
    getForkSimStatus()
      .then((s) => setForkConfigured(Boolean(s.configured)))
      .catch(() => setForkConfigured(false));
  }, []);

  function selectEcosystem(next: EcosystemId, nextChainId: string) {
    setEcosystem(next);
    setChainId(nextChainId);
    setVector(null);
    setParams({});
    setAddress("");
    setAuthorized(false);
  }

  function loadHistoryEntry(h: any) {
    setAddress(h.address || "");
    if (h.ecosystem) setEcosystem(h.ecosystem);
    if (h.chainId) setChainId(h.chainId);
    if (h.vectorId) {
      const found = (h.ecosystem ? getAdapter(h.ecosystem) : adapter).attackVectors().find((v) => v.id === h.vectorId);
      if (found) setVector(found);
    }
  }

  async function runReview() {
    if (!address) {
      toast("Enter a target contract address.", "error");
      return;
    }
    const v = adapter.validateAddress(address);
    if (!v.ok) {
      toast(v.hint || "Invalid address for selected ecosystem.", "error");
      return;
    }
    if (!vector) {
      toast("Select a risk class.", "error");
      return;
    }
    if (!canRunAiAnalysis) {
      setUpgradeLimitOpen(true);
      toast("Monthly AI analysis limit reached. Sign in or upgrade to Pro.", "warn");
      return;
    }

    setPhase("reviewing");
    setStepIdx(0);
    setStepMsg(SIM_STEPS[0].label);
    setResult(null);
    setSimResult(null);
    setErrMsg("");
    setPanel("hypotheses");

    const stepTimer = window.setInterval(() => {
      setStepIdx((i) => {
        const next = Math.min(i + 1, SIM_STEPS.length - 1);
        setStepMsg(SIM_STEPS[next].label);
        return next;
      });
    }, 2800);

    try {
      const focus = focusForVector(vector.id);
      const evidenceNote = [
        `Reviewer-selected risk class: ${vector.name} (${vector.desc})`,
        `Preconditions of interest: ${vector.techNote}`,
        Object.keys(params).length ? `Reviewer parameters: ${JSON.stringify(params)}` : "",
      ]
        .filter(Boolean)
        .join(" ");

      const engine = await runHypothesisEngine({
        address: v.normalized || address,
        chain: chainName,
        chainId,
        ecosystem,
        focus,
        evidenceNote,
      });

      window.clearInterval(stepTimer);
      setStepIdx(SIM_STEPS.length - 1);
      setStepMsg(SIM_STEPS[SIM_STEPS.length - 1].label);

      const retained = engine.hypotheses?.retained ?? [];
      const finalResult = {
        ...engine,
        vector: vector.name,
        vectorId: vector.id,
        focus,
        address: v.normalized || address,
        chain: chainName,
        chainId,
        ecosystem,
        params: { ...params },
        contractName: engine.evidencePack?.notes || "Unknown",
        ts: new Date().toISOString(),
      };
      setResult(finalResult);
      setPhase("reviewed");
      await recordAiAnalysis();

      if (!engine.ok) {
        toast("Review did not finish completely — see errors and any evidence collected.", "warn");
      }

      const entry = {
        vector: vector.name,
        vectorId: vector.id,
        address: v.normalized || address,
        chain: chainName,
        chainId,
        ecosystem,
        contractName: finalResult.contractName,
        retained: retained.length,
        topSeverity: retained.length ? topSeverity(retained) : "info",
        confidence: pct(engine.hypotheses?.overallConfidence ?? 0),
        unfinished: !engine.ok,
        ts: finalResult.ts,
      };
      const hist = [entry, ...(((await sg("sim_history_v2")) as any[]) || [])].slice(0, 25);
      await ss("sim_history_v2", hist);
      setHistory(hist);
      setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
    } catch (e: any) {
      window.clearInterval(stepTimer);
      setErrMsg(e.message || "Evidence review failed");
      setPhase("error");
    }
  }

  async function runFork(hypothesisId?: string) {
    if (!isEvm) {
      toast("Fork simulation is EVM-only in this version.", "warn");
      return;
    }
    if (!vector || !isEvmForkVector(vector.id)) {
      toast("This risk class has no fork harness yet.", "warn");
      return;
    }
    if (!authorized) {
      toast("Confirm you are authorized to test this contract on a fork.", "error");
      return;
    }
    if (!forkConfigured) {
      toast("Fork simulation is not configured on the server.", "warn");
      return;
    }
    if (!canRunAiAnalysis) {
      setUpgradeLimitOpen(true);
      return;
    }

    setSimBusy(true);
    setSimResult(null);
    try {
      const out = await runForkSimulation({
        address,
        chainId,
        vectorId: vector.id,
        params,
        hypothesisId,
        authorized: true,
      });
      setSimResult(out);
      setPhase("reviewed");
      setPanel("fork");
      await recordAiAnalysis();
      setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 100);
    } catch (e: any) {
      setErrMsg(e.message || "Fork simulation failed");
      setPhase("error");
    } finally {
      setSimBusy(false);
    }
  }

  function reset() {
    setPhase("idle");
    setResult(null);
    setSimResult(null);
    setSimBusy(false);
    setErrMsg("");
    setPanel("hypotheses");
  }

  const retained: any[] = result?.hypotheses?.retained ?? [];
  const rejected: any[] = result?.hypotheses?.rejected ?? [];
  const reviewFinished = Boolean(result?.ok);
  const hasRisk = retained.length > 0;
  const worst = hasRisk ? topSeverity(retained) : "info";
  const headColor = !reviewFinished
    ? "#eab308"
    : hasRisk
      ? SEVERITY_COLOR[worst] || colors.primaryHex
      : colors.safeHex;
  const evidencePack = result?.evidencePack;
  const canFork =
    isEvm && forkConfigured && !!vector && isEvmForkVector(vector.id) && phase === "reviewed" && reviewFinished;

  return (
    <div className="page-container py-8 sm:py-10">
      <div className="mx-auto max-w-content">
        <SectionHead
          title="Security Lab"
          sub="Step 1: evidence-backed risk review. Step 2 (EVM): validate on a disposable mainnet fork. Nothing is ever broadcast to live networks."
        />

        <div className="mb-5 flex items-start gap-2.5 rounded-lg border border-amber-400/30 bg-amber-400/[0.06] px-3.5 py-3 font-mono text-[11px] leading-relaxed text-foreground">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-400" aria-hidden />
          <span>
            <strong className="text-amber-400">Fork only — no mainnet transactions.</strong>{" "}
            Review is read-only. Simulation runs allowlisted harnesses against a state copy (Tenderly or Anvil fork).
            {!isEvm && " Non-EVM chains support review only in this version."}
            {isEvm && !forkConfigured && " Fork backend is not configured — review still works; set Tenderly or EVM_FORK_RPC_URL to enable Step 2."}
          </span>
        </div>

        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(280px,360px)_1fr]">
          <aside className="surface-card sticky top-[74px] p-5 lg:p-[22px]">
            <div className="mb-5">
              <div className="mb-2.5 font-mono text-[10px] font-bold uppercase tracking-widest text-primary">Target</div>
              <div className="mb-2.5 min-w-0">
                <EcosystemChainPicker ecosystem={ecosystem} chainId={chainId} onChange={selectEcosystem} size="sm" />
              </div>
              <TextInput
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder={`${adapter.ecosystem.label} address`}
              />
            </div>

            <div className="mb-5">
              <div className="mb-2.5 font-mono text-[10px] font-bold uppercase tracking-widest text-primary">
                Risk class
              </div>
              <div className="flex flex-col gap-1">
                {attackVectors.map((v) => {
                  const active = vector?.id === v.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        setVector(v);
                        setParams({});
                      }}
                      className={cn(
                        "rounded-lg border px-3.5 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        active ? "border-primary bg-primary/[0.08]" : "border-border bg-background hover:bg-foreground/[0.03]",
                      )}
                    >
                      <div className={cn("mb-1 font-mono text-xs font-bold", active ? "text-primary" : "text-foreground")}>
                        {v.name}
                      </div>
                      <div className="font-mono text-[10px] leading-relaxed text-muted-foreground">{v.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {vector && (
              <div className="mb-5">
                <div className="mb-2.5 font-mono text-[10px] font-bold uppercase tracking-widest text-primary">
                  Hints {isEvm ? "(used in review + fork)" : "(optional)"}
                </div>
                <div className="mb-2.5 flex gap-2 rounded-lg border border-primary/25 bg-primary/[0.06] px-3 py-2 font-mono text-[10px] leading-relaxed text-primary">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  <span>{vector.techNote}</span>
                </div>
                {vector.params.map((p) => (
                  <div key={p.key} className="mb-2.5">
                    <div className="mb-1 font-mono text-[10px] text-muted-foreground">{p.label}</div>
                    <TextInput
                      value={params[p.key] || ""}
                      onChange={(e) => setParams((ps) => ({ ...ps, [p.key]: e.target.value }))}
                      placeholder={p.placeholder}
                    />
                  </div>
                ))}
              </div>
            )}

            {isEvm && (
              <label className="mb-4 flex cursor-pointer items-start gap-2.5 font-mono text-[11px] leading-relaxed text-muted-foreground">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={authorized}
                  onChange={(e) => setAuthorized(e.target.checked)}
                />
                <span>I own this contract or am authorized to security-test it on a disposable fork.</span>
              </label>
            )}

            <PrimaryBtn
              onClick={runReview}
              disabled={phase === "reviewing" || simBusy}
              className="w-full"
              style={{ width: "100%", justifyContent: "center" }}
            >
              {phase === "reviewing" ? (
                <>
                  <Spinner size={16} color="currentColor" /> Reviewing…
                </>
              ) : (
                "1 · Run evidence review"
              )}
            </PrimaryBtn>

            {canFork && (
              <SecondaryBtn
                onClick={() => runFork()}
                disabled={simBusy || !authorized}
                className="mt-2.5 w-full"
                style={{ width: "100%", justifyContent: "center" }}
              >
                {simBusy ? (
                  <>
                    <Spinner size={16} color="currentColor" /> Running on fork…
                  </>
                ) : (
                  <>
                    <FlaskConical className="size-3.5" aria-hidden /> 2 · Run on fork
                  </>
                )}
              </SecondaryBtn>
            )}

            {history.length > 0 && phase === "idle" && (
              <div className="mt-5 border-t border-border pt-4">
                <div className="mb-2.5 font-mono text-[9px] font-bold uppercase tracking-widest text-muted-foreground">
                  Recent reviews
                </div>
                {history.slice(0, 6).map((h: any, i: number) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => loadHistoryEntry(h)}
                    className="flex w-full items-center gap-2.5 border-b border-border/50 py-2.5 text-left last:border-b-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span
                      className={cn(
                        "flex size-7 shrink-0 items-center justify-center rounded-md",
                        h.retained > 0 ? "bg-primary/10 text-primary" : "bg-safe/10 text-safe",
                      )}
                    >
                      {h.retained > 0 ? <Brain className="size-3.5" aria-hidden /> : <Shield className="size-3.5" aria-hidden />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-mono text-[11px] font-semibold text-foreground">{h.vector}</div>
                      <div className="font-mono text-[10px] text-muted-foreground">{short(h.address)}</div>
                    </div>
                    {h.unfinished ? (
                      <Tag color="#eab308">UNFINISHED</Tag>
                    ) : h.retained > 0 ? (
                      <Tag color={SEVERITY_COLOR[h.topSeverity] || "#eab308"}>{h.retained}</Tag>
                    ) : (
                      <Tag color={colors.safeHex}>CLEAR</Tag>
                    )}
                  </button>
                ))}
              </div>
            )}
          </aside>

          <div ref={resultsRef}>
            {phase === "idle" && (
              <EmptyState
                title="Ready for a lab pass"
                description="Pick a target and a risk class. First we gather verifiable evidence and list problems worth checking. On EVM, you can then run an allowlisted harness against a mainnet fork — never against live funds."
              />
            )}

            {phase === "reviewing" && (
              <div className="surface-card animate-text-reveal p-6 sm:p-7">
                <div className="mb-1.5 flex items-center gap-3">
                  <Spinner size={18} />
                  <div className="font-display text-lg font-bold text-foreground">Evidence review running</div>
                </div>
                <div className="mb-1 font-mono text-xs text-primary">{stepMsg}…</div>
                <div className="mb-4 font-mono text-[11px] text-muted-foreground">
                  {short(address)} · {chainName}
                </div>
                <div className="grid grid-cols-1 gap-0.5">
                  {SIM_STEPS.map((s, i) => (
                    <div
                      key={i}
                      className={cn(
                        "flex items-center gap-2.5 py-1 text-xs",
                        i < stepIdx && "text-muted-foreground",
                        i === stepIdx && "text-primary",
                        i > stepIdx && "text-muted-foreground/40",
                      )}
                    >
                      <span className="flex size-4 shrink-0 items-center justify-center">
                        {i < stepIdx ? (
                          <Check className="size-3.5 text-safe" aria-hidden />
                        ) : i === stepIdx ? (
                          <ChevronRight className="size-3.5 text-primary" aria-hidden />
                        ) : null}
                      </span>
                      <span className="font-mono leading-snug">{s.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {phase === "error" && (
              <div className="rounded-lg border border-destructive/25 bg-destructive/[0.04] px-6 py-8 text-center">
                <div className="mb-2 font-mono text-xs font-bold uppercase tracking-widest text-red-400">
                  Lab step failed
                </div>
                <div className="mb-5 font-mono text-sm text-foreground">{errMsg}</div>
                <SecondaryBtn onClick={reset}>
                  <RotateCcw className="size-3.5" aria-hidden /> Try again
                </SecondaryBtn>
              </div>
            )}

            {phase === "reviewed" && result && (
              <div className="animate-text-reveal">
                <div
                  className="mb-4 rounded-lg border p-5 sm:p-6"
                  style={{
                    background: `${headColor}0a`,
                    borderColor: `${headColor}40`,
                  }}
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex items-center gap-4">
                      <span
                        className="flex size-12 shrink-0 items-center justify-center rounded-lg"
                        style={{ background: `${headColor}18`, color: headColor }}
                      >
                        {!reviewFinished ? (
                          <AlertTriangle className="size-6" aria-hidden />
                        ) : hasRisk ? (
                          <Brain className="size-6" aria-hidden />
                        ) : (
                          <Shield className="size-6" aria-hidden />
                        )}
                      </span>
                      <div>
                        <div className="mb-1 font-display text-lg font-bold sm:text-xl" style={{ color: headColor }}>
                          {!reviewFinished
                            ? "Review did not finish"
                            : hasRisk
                              ? `${retained.length} worth checking`
                              : "Nothing strong enough to keep"}
                        </div>
                        <div className="font-mono text-xs text-muted-foreground">
                          {result.vector} · {result.chain} · Confidence:{" "}
                          <strong className="text-foreground">{pct(result.hypotheses?.overallConfidence ?? 0)}%</strong>
                        </div>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <DataCard label="Worth checking" value={String(retained.length)} color={colors.fg} />
                      <DataCard label="Not supported" value={String(rejected.length)} color={colors.fg} />
                      <DataCard label="Top severity" value={hasRisk ? worst : "—"} color={hasRisk ? headColor : colors.fg} />
                      <DataCard
                        label="Evidence"
                        value={evidencePack?.sourceAvailable ? "verified" : evidencePack?.classification || "limited"}
                        color={colors.fg}
                      />
                    </div>
                  </div>
                  {result.hypotheses?.summary && (
                    <div className="mt-4 border-t border-border pt-3.5 font-mono text-xs leading-relaxed text-foreground">
                      {result.hypotheses.summary}
                    </div>
                  )}
                  {!reviewFinished && result.errors?.length > 0 && (
                    <div className="mt-3 rounded-lg border border-amber-400/25 bg-amber-400/[0.05] p-3 font-mono text-[11px] text-foreground">
                      {result.errors.map((e: any, i: number) => (
                        <div key={i}>
                          • {e.agent}: {e.error}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="mb-4 flex gap-0 overflow-x-auto border-b border-border">
                  {(
                    [
                      ["hypotheses", `Worth checking (${retained.length})`],
                      ["evidence", "What we looked at"],
                      ["trace", "How this was checked"],
                      ...(simResult ? [["fork", "Fork result"] as const] : []),
                    ] as const
                  ).map(([id, lbl]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setPanel(id)}
                      className={cn(
                        "shrink-0 border-b-2 px-4 py-2.5 font-mono text-[11px] font-semibold transition-colors focus-visible:outline-none",
                        panel === id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {panel === "hypotheses" && (
                  <div className="animate-text-reveal">
                    {reviewFinished && retained.length === 0 && (
                      <div className="surface-card px-6 py-7 text-center font-mono text-xs leading-relaxed text-muted-foreground">
                        No hypothesis survived the second pass with enough evidence. That is not proof the target is safe —
                        only that available evidence did not ground a specific, testable failure mode. See gaps under “What
                        we looked at”.
                      </div>
                    )}

                    {retained.map((h: any, i: number) => {
                      const sevColor = SEVERITY_COLOR[h.severityIfConfirmed] || colors.muted;
                      return (
                        <div
                          key={h.id || i}
                          className="surface-card mb-3 border-l-[3px] p-4 sm:p-[18px]"
                          style={{ borderLeftColor: sevColor }}
                        >
                          <div className="mb-2.5 flex flex-wrap items-start justify-between gap-3">
                            <div className="font-display text-[15px] font-bold text-foreground">{h.title}</div>
                            <div className="flex flex-wrap gap-1.5">
                              <Tag color={sevColor}>{h.severityIfConfirmed} if true</Tag>
                              <Tag color={colors.primaryHex}>{h.category}</Tag>
                              <Tag>sure {pct(h.confidence)}%</Tag>
                            </div>
                          </div>
                          <div className="mb-3 font-mono text-xs leading-relaxed text-foreground">{h.rationale}</div>
                          {h.preconditions?.length > 0 && (
                            <HypSection label="Needs to be true" color="text-muted-foreground" items={h.preconditions} />
                          )}
                          {h.safeValidations?.length > 0 && (
                            <HypSection label="What to test (defensive)" color="text-safe" items={h.safeValidations} />
                          )}
                          {h.monitoringSignals?.length > 0 && (
                            <HypSection label="What to watch" color="text-sky-400" items={h.monitoringSignals} />
                          )}
                          {canFork && (
                            <div className="mt-3">
                              <SecondaryBtn onClick={() => runFork(h.id)} disabled={!authorized || simBusy}>
                                <FlaskConical className="size-3.5" aria-hidden /> Run this on fork
                              </SecondaryBtn>
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {rejected.length > 0 && (
                      <div className="mt-4">
                        <div className="mb-2.5 font-mono text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                          Not supported ({rejected.length})
                        </div>
                        {rejected.map((r: any, i: number) => (
                          <div
                            key={r.id || i}
                            className="mb-1.5 flex gap-2.5 rounded-lg border border-border bg-background px-3 py-2.5"
                          >
                            <X className="mt-0.5 size-3.5 shrink-0 text-red-400" aria-hidden />
                            <div className="min-w-0 flex-1">
                              <div className="mb-0.5 font-mono text-xs font-semibold text-foreground">{r.title}</div>
                              <div className="font-mono text-[11px] leading-relaxed text-muted-foreground">{r.reason}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="mt-4 flex gap-2.5">
                      <SecondaryBtn onClick={reset}>
                        <RotateCcw className="size-3.5" aria-hidden /> New lab pass
                      </SecondaryBtn>
                    </div>
                  </div>
                )}

                {panel === "evidence" && (
                  <div className="animate-text-reveal">
                    {!evidencePack && (
                      <div className="surface-card px-6 py-7 text-center font-mono text-xs text-muted-foreground">
                        No evidence pack was produced.
                      </div>
                    )}
                    {evidencePack && (
                      <>
                        <div className="mb-3.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <DataCard label="Classification" value={evidencePack.classification} color={colors.fg} />
                          <DataCard
                            label="Source"
                            value={evidencePack.sourceAvailable ? "available" : "unavailable"}
                            color={colors.fg}
                          />
                          <DataCard
                            label="Feed alerts"
                            value={String(evidencePack.relatedFeedAlerts ?? 0)}
                            color={colors.fg}
                          />
                        </div>
                        {evidencePack.observedFacts?.length > 0 && (
                          <div className="mb-3.5">
                            <div className="mb-2.5 font-mono text-[10px] font-bold uppercase tracking-widest text-primary">
                              Observed facts
                            </div>
                            {evidencePack.observedFacts.map((f: any, i: number) => (
                              <div
                                key={i}
                                className="mb-1.5 flex items-start gap-2.5 rounded-lg border border-border bg-background px-3 py-2"
                              >
                                <Tag color={colors.primaryHex}>{f.source}</Tag>
                                <div className="font-mono text-xs leading-relaxed text-foreground">{f.fact}</div>
                              </div>
                            ))}
                          </div>
                        )}
                        {evidencePack.sourceExcerpt && (
                          <div className="mb-3.5">
                            <div className="mb-2.5 font-mono text-[10px] font-bold uppercase tracking-widest text-primary">
                              Source excerpt
                            </div>
                            <pre className="max-h-[260px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-background p-3.5 font-mono text-[11px] leading-relaxed text-foreground">
                              {evidencePack.sourceExcerpt}
                            </pre>
                          </div>
                        )}
                        {evidencePack.gaps?.length > 0 && (
                          <div className="rounded-lg border border-amber-400/25 bg-amber-400/[0.05] p-3.5">
                            <div className="mb-2 font-mono text-[10px] font-bold uppercase tracking-widest text-amber-400">
                              Evidence gaps
                            </div>
                            {evidencePack.gaps.map((g: string, i: number) => (
                              <div key={i} className="font-mono text-xs leading-relaxed text-foreground">
                                • {g}
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {panel === "trace" && (
                  <div className="animate-text-reveal">
                    <p className="mb-3 font-mono text-[11px] leading-relaxed text-muted-foreground">
                      Three agents: look up facts → draft possible problems → drop unsupported claims. Timing and
                      providers below.
                    </p>
                    <div className="mb-3.5 overflow-hidden rounded-lg border border-border bg-background">
                      {(result.trace?.perAgent ?? []).map((a: any, i: number) => (
                        <div
                          key={i}
                          className={cn(
                            "grid grid-cols-1 items-center gap-2 px-3.5 py-2.5 font-mono text-[11px] sm:grid-cols-[1fr_auto_auto_auto] sm:gap-3",
                            i < result.trace.perAgent.length - 1 && "border-b border-border/60",
                          )}
                        >
                          <div className="font-semibold text-foreground">{a.agent}</div>
                          <div className={a.ok ? "text-safe" : "text-red-400"}>{a.ok ? "ok" : "failed"}</div>
                          <div className="text-muted-foreground">
                            {a.provider || "—"}
                            {a.model ? ` · ${a.model}` : ""}
                          </div>
                          <div className="text-muted-foreground">{a.latencyMs}ms</div>
                        </div>
                      ))}
                    </div>
                    <div className="font-mono text-[11px] italic leading-relaxed text-muted-foreground">{result.scope}</div>
                  </div>
                )}

                {panel === "fork" && simResult && (
                  <div className="animate-text-reveal">
                    <div
                      className="mb-4 rounded-lg border p-5"
                      style={{
                        borderColor: `${OUTCOME_COLOR[simResult.outcome] || colors.muted}55`,
                        background: `${OUTCOME_COLOR[simResult.outcome] || colors.muted}0a`,
                      }}
                    >
                      <div className="mb-2 font-display text-lg font-bold" style={{ color: OUTCOME_COLOR[simResult.outcome] }}>
                        {String(simResult.outcome).replace(/_/g, " ")}
                      </div>
                      <div className="font-mono text-[11px] text-muted-foreground">
                        {simResult.backend} · capability: {simResult.capability} · txs: {simResult.txsSimulated}
                        {simResult.forkBlock ? ` · block ${simResult.forkBlock}` : ""}
                        {simResult.hypothesisId ? ` · hypothesis ${simResult.hypothesisId}` : ""}
                      </div>
                      <div className="mt-3 font-mono text-[11px] text-amber-400">{simResult.disclaimer}</div>
                      {simResult.error && (
                        <div className="mt-2 font-mono text-xs text-red-400">{simResult.error}</div>
                      )}
                    </div>
                    {simResult.balanceDeltas?.length > 0 && (
                      <div className="mb-3.5">
                        <div className="mb-2 font-mono text-[10px] font-bold uppercase tracking-widest text-primary">
                          Balance deltas
                        </div>
                        {simResult.balanceDeltas.map((d: any, i: number) => (
                          <div key={i} className="mb-1 font-mono text-[11px] text-foreground">
                            {d.label || short(d.address)}: {d.before} → {d.after} (Δ {d.delta})
                          </div>
                        ))}
                      </div>
                    )}
                    {simResult.callTrace?.length > 0 && (
                      <div className="mb-3.5">
                        <div className="mb-2 font-mono text-[10px] font-bold uppercase tracking-widest text-primary">
                          Call trace
                        </div>
                        {simResult.callTrace.map((line: string, i: number) => (
                          <div key={i} className="font-mono text-[11px] text-foreground">
                            • {line}
                          </div>
                        ))}
                      </div>
                    )}
                    {simResult.notes?.map((n: string, i: number) => (
                      <div key={i} className="mb-1 font-mono text-xs leading-relaxed text-muted-foreground">
                        {n}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
        {isEvm && <FoundrySandboxPanel chainId={chainId} address={address} />}
      </div>
      <UpgradeLimitModal open={upgradeLimitOpen} onOpenChange={setUpgradeLimitOpen} limitType="ai" />
    </div>
  );
}

function HypSection({ label, color, items }: { label: string; color: string; items: string[] }) {
  return (
    <div className="mb-2.5">
      <div className={cn("mb-1.5 font-mono text-[9px] font-bold uppercase tracking-wider", color)}>{label}</div>
      {items.map((item, i) => (
        <div key={i} className="pl-1 font-mono text-xs leading-relaxed text-foreground">
          • {item}
        </div>
      ))}
    </div>
  );
}
