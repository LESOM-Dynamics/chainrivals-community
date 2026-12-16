import { useState, useRef, useEffect } from "react";
import { useAccount } from "wagmi";
import { Check, ChevronRight } from "lucide-react";
import { CHAINS, CHAINS_BY_ID, SCAN_STEPS_LIST } from "@/lib/constants";
import { ADAPTERS, getAdapter, getAdapterForChain } from "@/adapters/registry";
import type { DiscoveryReport, EcosystemId, RelatedProgram } from "@/adapters/types";
import { EcosystemChainPicker } from "@/components/EcosystemChainPicker";
import { EcosystemWalletConnect } from "@/components/EcosystemWalletConnect";
import { ContractDiscoveryPanel, contractKey } from "@/components/discovery/ContractDiscoveryPanel";
import { scoreCol, riskLbl, sleep } from "@/lib/helpers";
import { callAI, discoverWallet, getContractSource, runDeepResearch } from "@/lib/api";
import { detectAddress } from "@/features/address/detectAddress";
import { sg, ss } from "@/lib/storage";
import { useToast } from "@/contexts/ToastContext";
import { useUsage } from "@/hooks/use-usage";
import { ScoreArc, IssueCard, PrimaryBtn, SecondaryBtn, SevBadge } from "@/components/shared-ui";
import { SmartAddressInput } from "@/features/address/SmartAddressInput";
import { UpgradeLimitModal } from "@/components/auth/UpgradeLimitModal";
import { colors } from "@/design-system/tokens";
import { Logo } from "@/components/Logo";
import { cn } from "@/lib/utils";

type ScanResult = {
  address: string;
  chain: string;
  chainId?: string;
  contractName: string;
  contractType: string;
  score: number;
  overallRisk: string;
  summary: string;
  issues: any[];
  positives: string[];
  gasOptimizations: string[];
  source: string;
  evidenceNote: string;
  ecosystem: string;
  compiler: string;
  proxy: boolean;
  scannedAt: string;
};

export default function Scanner() {
  const toast = useToast();
  const { canScan, recordScan, isPro } = useUsage();
  const [upgradeLimitOpen, setUpgradeLimitOpen] = useState(false);
  const [upgradeLimitType, setUpgradeLimitType] = useState<"scan" | "ai">("scan");
  const [address, setAddress] = useState("");
  const [ecosystem, setEcosystem] = useState<EcosystemId>("evm");
  const [selectedChainId, setChainId] = useState("1");
  const chainId = selectedChainId;
  const [discovery, setDiscovery] = useState<DiscoveryReport | null>(null);
  const [discoveryLoading, setDiscoveryLoading] = useState(false);
  const [selectedContracts, setSelectedContracts] = useState<Set<string>>(new Set());
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number } | null>(null);
  const [batchResults, setBatchResults] = useState<ScanResult[]>([]);
  const [scanState, setScanState] = useState<"idle" | "discovering" | "scanning" | "results" | "batch_results" | "error">("idle");
  const [step, setStep] = useState(0);
  const [progress, setProgress] = useState(0);
  const [stepMsg, setStepMsg] = useState("");
  const [result, setResult] = useState<ScanResult | null>(null);
  const [err, setErr] = useState("");
  const [errCode, setErrCode] = useState<string | undefined>();
  /** What the scan could establish without AI (shown when the AI review is unavailable). */
  const [evidence, setEvidence] = useState<{ name?: string; verified: boolean; compiler?: string; proxy: boolean; note?: string } | null>(null);
  /** false when this server has no AI provider set up (from /api/health). */
  const [aiAvailable, setAiAvailable] = useState<boolean | null>(null);
  const errorRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/health")
      .then((r) => r.json())
      .then((h) => { if (alive && typeof h?.checks?.ai === "boolean") setAiAvailable(h.checks.ai); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (scanState === "error") errorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [scanState]);
  const [scanned, setScanned] = useState("");
  const [tab, setTab] = useState("issues");
  const [research, setResearch] = useState<any>(null);
  const [researchState, setResearchState] = useState<"idle" | "running" | "done" | "error">("idle");
  const [researchError, setResearchError] = useState("");
  const resultsRef = useRef<HTMLDivElement>(null);
  const { address: connectedAddress, isConnected } = useAccount();

  const showHero = scanState === "idle" || scanState === "error" || scanState === "discovering";
  const isScanning = scanState === "scanning";
  const showMarketing = showHero;

  function resolveAdapter(a: string, preferredChainId?: string) {
    let adapter = getAdapter(ecosystem);
    let resolvedChainId = preferredChainId || selectedChainId;
    const v = adapter.validateAddress(a);
    if (!v.ok) {
      const matches = ADAPTERS.filter((candidate) => candidate.validateAddress(a).ok);
      if (matches.length !== 1) return null;
      adapter = matches[0];
      resolvedChainId = preferredChainId || (adapter.chains.find((c) => !c.isTestnet) ?? adapter.chains[0]).id;
    }
    return { adapter, chainId: resolvedChainId };
  }

  async function persistScan(final: ScanResult) {
    const lbEntry = { address: final.address, name: final.contractName, chain: final.chain, score: final.score, risk: final.overallRisk, scannedAt: final.scannedAt };
    const lb: any[] = await sg("lb_v2") || [];
    const idx = lb.findIndex((e: any) => e.address.toLowerCase() === final.address.toLowerCase());
    if (idx >= 0) lb[idx] = lbEntry; else lb.unshift(lbEntry);
    await ss("lb_v2", lb.sort((a: any, b: any) => b.score - a.score).slice(0, 50));
    const hist: any[] = await sg("hist_v2") || [];
    hist.unshift(lbEntry);
    await ss("hist_v2", hist.slice(0, 30));
  }

  /** Core contract audit. Returns the result (or null on soft failure when silent). */
  async function doScan(addr?: string, opts?: { chainId?: string; silent?: boolean; skipClassify?: boolean }): Promise<ScanResult | null> {
    const a = (addr || address).trim();
    if (!a) { toast("Enter a contract address.", "error"); return null; }
    const resolved = resolveAdapter(a, opts?.chainId);
    if (!resolved) {
      toast("Invalid address for selected ecosystem.", "error");
      return null;
    }
    const { adapter } = resolved;
    const scanChainId = resolved.chainId;
    if (adapter.ecosystem.id !== ecosystem || scanChainId !== selectedChainId) {
      setEcosystem(adapter.ecosystem.id);
      setChainId(scanChainId);
    }
    if (!canScan) {
      setUpgradeLimitType("scan");
      setUpgradeLimitOpen(true);
      toast("Monthly scan limit reached. Sign in or upgrade to Pro.", "warn");
      return null;
    }
    if (!opts?.silent) {
      setScanState("scanning");
      setStep(0);
      setProgress(0);
      setErr("");
      setErrCode(undefined);
      setEvidence(null);
      setResult(null);
      setResearch(null);
      setResearchState("idle");
      setResearchError("");
      setScanned(a);
      setTab("issues");
    }
    const adv = (i: number, m?: string) => {
      if (opts?.silent) return;
      setStep(i);
      setStepMsg(m || SCAN_STEPS_LIST[i]);
      setProgress(Math.round((i / SCAN_STEPS_LIST.length) * 100));
    };
    try {
      adv(0); await sleep(opts?.silent ? 0 : 250);
      if (!opts?.skipClassify) {
        const addressType = await adapter.classify(a, scanChainId);
        if (addressType === "wallet") {
          throw new Error("This address is a wallet on the selected chain. Run discovery to find related contracts.");
        }
      }
      adv(1, "Fetching program evidence…");
      const info = await getContractSource(a, scanChainId);
      if (info.lookupFailed) {
        // Never score code we could not look at: an outage is not "unverified".
        const reason = info.unavailableReason || "The network's explorer or node could not be reached.";
        const notSetUp = /not set up/i.test(reason);
        const error = new Error(
          `${reason} No scan was run and nothing was charged.${notSetUp ? " Contracts on this network can be checked once the server's administrator sets this up." : " Please try again shortly."}`,
        ) as Error & { code?: string };
        error.code = "lookup_failed";
        throw error;
      }
      if (!opts?.silent) {
        setEvidence({
          name: info.name || undefined,
          verified: Boolean(info.ok && info.source),
          compiler: info.compiler || undefined,
          proxy: Boolean(info.proxy),
          note: info.unavailableReason || undefined,
        });
      }
      await sleep(opts?.silent ? 0 : 200); adv(2); await sleep(opts?.silent ? 0 : 200); adv(3, "Running AI security analysis…");

      const chainMeta = CHAINS_BY_ID[scanChainId];
      const ai = await callAI({
        task: "contract_audit",
        input: {
          address: a,
          chainId: scanChainId,
          ecosystem: adapter.ecosystem.id,
          name: info.name || undefined,
          compiler: info.compiler || undefined,
          proxy: Boolean(info.proxy),
          source: info.source || undefined,
          unavailableReason: info.unavailableReason || undefined,
        },
      });
      // Never show a made-up score: a reply without one is an error, not a 50/100 "result".
      const aiScore = Number(ai?.score);
      if (!ai || Array.isArray(ai) || ai._raw !== undefined || !Number.isFinite(aiScore)) {
        throw new Error("The AI analysis came back incomplete, so no score was produced. Please run the scan again.");
      }

      await sleep(opts?.silent ? 0 : 150); adv(4); await sleep(opts?.silent ? 0 : 150); adv(5); await sleep(opts?.silent ? 0 : 100); adv(6);
      if (!opts?.silent) setProgress(100);

      const final: ScanResult = {
        address: a,
        chain: CHAINS.find((c) => c.id === scanChainId)?.name || "Ethereum",
        chainId: scanChainId,
        contractName: info.ok ? info.name : "Unverified",
        contractType: ai.contractType || "Unknown",
        score: Math.round(Math.min(100, Math.max(0, aiScore))),
        overallRisk: ai.overallRisk || "MEDIUM",
        summary: ai.summary || "",
        issues: ai.issues || [],
        positives: ai.positives || [],
        gasOptimizations: ai.gasOptimizations || [],
        source: info.ok ? info.source : "",
        evidenceNote: info.unavailableReason || "",
        ecosystem: adapter.ecosystem.id,
        compiler: info.compiler || "",
        proxy: info.proxy || false,
        scannedAt: new Date().toISOString(),
      };
      await recordScan();
      await persistScan(final);
      if (!opts?.silent) {
        setResult(final);
        setScanState("results");
        setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
      }
      return final;
    } catch (e: any) {
      if (e?.code === "usage_limit") { setUpgradeLimitType("scan"); setUpgradeLimitOpen(true); }
      if (!opts?.silent) {
        setErr(e.message || "Scan failed.");
        setErrCode(e?.code);
        setScanState("error");
      }
      return null;
    }
  }

  async function runDiscovery(wallet: string, chainIds?: string[]) {
    setDiscoveryLoading(true);
    setScanState("discovering");
    setErr("");
    setDiscovery(null);
    setSelectedContracts(new Set());
    setBatchResults([]);
    try {
      const report = await discoverWallet(wallet, {
        chainIds,
        includeInteracted: true,
      });
      setDiscovery(report);
      const priority = report.contracts.filter(
        (c) => c.scanEligible && (c.relation === "owns" || c.relation === "deployed" || c.relation === "factory_created"),
      );
      setSelectedContracts(new Set(priority.map(contractKey)));
      setScanState("idle");
      toast(
        report.contracts.length
          ? `Found ${report.contracts.length} related contract(s) across ${report.coverage.filter((c) => c.status === "ok" || c.status === "partial").length} network(s).`
          : "No related contracts found on probed networks.",
        report.contracts.length ? "success" : "info",
      );
    } catch (e: any) {
      setErr(e.message || "Discovery failed.");
      setScanState("error");
    } finally {
      setDiscoveryLoading(false);
    }
  }

  /** Check Now: classify → contract scan or wallet discovery. */
  async function handleCheckNow() {
    const a = address.trim();
    if (!a) { toast("Enter a wallet or contract address.", "error"); return; }
    setDiscovery(null);
    setBatchResults([]);
    setSelectedContracts(new Set());

    const detection = await detectAddress(a, process.env.NEXT_PUBLIC_DEFAULT_EVM_RPC_URL);
    if (!detection.isValid) {
      toast(detection.feedback || "Invalid address.", "error");
      return;
    }

    const preferredChain =
      detection.detectedChainIds.find((id) => id === selectedChainId) ||
      detection.detectedChainIds.find((id) => !CHAINS_BY_ID[id]?.isTestnet) ||
      detection.detectedChainIds[0] ||
      selectedChainId;

    if (detection.primaryEcosystem) setEcosystem(detection.primaryEcosystem);
    if (preferredChain) setChainId(preferredChain);

    if (detection.type === "contract") {
      const contractHit =
        detection.raw.hits.find((h) => h.type === "contract" && h.chainId === preferredChain) ||
        detection.raw.hits.find((h) => h.type === "contract");
      await doScan(detection.normalized, {
        chainId: contractHit?.chainId || preferredChain,
        skipClassify: true,
      });
      return;
    }

    // Wallet or inconclusive → discovery (prefer detected chains; else selected chain)
    const chainIds =
      detection.detectedChainIds.length > 0
        ? detection.detectedChainIds.filter((id) => !CHAINS_BY_ID[id]?.isTestnet).slice(0, 8)
        : [preferredChain];
    await runDiscovery(detection.normalized, chainIds.length ? chainIds : undefined);
  }

  async function startDeepResearch() {
    if (!result || researchState === "running") return;
    setResearchState("running"); setResearchError("");
    try {
      const output = await runDeepResearch({ address: result.address, chain: result.chain, chainId: result.chainId, ecosystem: result.ecosystem || ecosystem, contractName: result.contractName, evidence: result.source, evidenceNote: result.evidenceNote });
      setResearch(output); setResearchState("done");
    } catch (e: any) {
      if (e?.code === "usage_limit") { setUpgradeLimitType("ai"); setUpgradeLimitOpen(true); }
      setResearchError(e.message || "Deep research failed."); setResearchState("error");
    }
  }

  async function scanOneDiscovered(contract: RelatedProgram) {
    setAddress(contract.address);
    await doScan(contract.address, { chainId: contract.chainId, skipClassify: true });
  }

  async function scanSelectedBatch() {
    if (!discovery || selectedContracts.size === 0) return;
    const queue = discovery.contracts.filter((c) => selectedContracts.has(contractKey(c)) && c.scanEligible);
    if (!queue.length) return;

    // Prioritize: owns → deployed → factory → proxy → self → interacted
    const rank: Record<string, number> = {
      owns: 0,
      deployed: 1,
      factory_created: 2,
      proxy_implementation: 3,
      self: 4,
      interacted: 5,
    };
    queue.sort((a, b) => (rank[a.relation] ?? 9) - (rank[b.relation] ?? 9));

    setBatchResults([]);
    setBatchProgress({ current: 0, total: queue.length });
    setScanState("scanning");
    setStepMsg(`Batch scanning 0/${queue.length}…`);
    setScanned(discovery.wallet);
    const collected: ScanResult[] = [];

    for (let i = 0; i < queue.length; i++) {
      if (!canScan && i > 0) {
        setUpgradeLimitType("scan");
        setUpgradeLimitOpen(true);
        toast("Monthly scan limit reached during batch. Partial results kept.", "warn");
        break;
      }
      const item = queue[i];
      setBatchProgress({ current: i + 1, total: queue.length });
      setStepMsg(`Scanning ${item.address.slice(0, 10)}… (${i + 1}/${queue.length})`);
      setProgress(Math.round(((i + 1) / queue.length) * 100));
      const scannedResult = await doScan(item.address, { chainId: item.chainId, silent: true, skipClassify: true });
      if (scannedResult) collected.push(scannedResult);
    }

    setBatchResults(collected);
    setBatchProgress(null);
    if (collected.length === 1) {
      setResult(collected[0]);
      setScanState("results");
    } else if (collected.length > 1) {
      setScanState("batch_results");
    } else {
      setErr("Batch scan produced no results.");
      setScanState("error");
    }
    setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
  }

  const crit = result?.issues.filter((i: any) => i.severity === "critical").length ?? 0;
  const high = result?.issues.filter((i: any) => i.severity === "high").length ?? 0;
  const med = result?.issues.filter((i: any) => i.severity === "medium").length ?? 0;
  const unp = result?.issues.filter((i: any) => !i.patched).length ?? 0;
  const pat = result?.issues.filter((i: any) => i.patched).length ?? 0;

  return (
    <>
      {showMarketing && (
        <section
          className="relative border-b border-border px-[var(--page-gutter)] pb-10 pt-10 sm:pb-14 sm:pt-14"
          style={{ background: "var(--hero-gradient)" }}
        >
          <div className="mx-auto max-w-content text-center">
            <div className="mb-6 flex justify-center sm:mb-7">
              <Logo size={72} />
            </div>
            <h1 className="text-display mx-auto mb-4 max-w-[680px] text-foreground">
              Has Your Smart Contract Been Pwned?
            </h1>
            <p className="mx-auto mb-8 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-[15px]">
              Analyze verified EVM source and Solana Anchor/Rust programs across multi-chain ecosystems. Over{" "}
              <span className="font-semibold text-primary">$13B+</span> lost to smart contract hacks since 2020.
            </p>
          </div>

          <div className="mx-auto w-full max-w-[820px]" data-tour="tour-scan">
            <div className="mb-3">
              <EcosystemChainPicker
                ecosystem={ecosystem}
                chainId={chainId}
                onChange={(eco, cid) => { setEcosystem(eco); setChainId(cid); }}
                size="sm"
              />
            </div>
            <SmartAddressInput
              value={address}
              onChange={(v) => { setAddress(v); setDiscovery(null); }}
              onScan={() => handleCheckNow()}
              disabled={discoveryLoading || isScanning}
              defaultRpcUrl={process.env.NEXT_PUBLIC_DEFAULT_EVM_RPC_URL}
              currentChainId={chainId}
              onSuggestedChainId={(cid) => {
                const a = getAdapterForChain(cid);
                if (a) { setEcosystem(a.ecosystem.id); setChainId(cid); }
              }}
            />
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <EcosystemWalletConnect
                ecosystem={ecosystem}
                onAddress={(walletAddress) => {
                  setAddress(walletAddress);
                  setDiscovery(null);
                }}
              />
              {isConnected && connectedAddress && (
                <button
                  type="button"
                  onClick={() => { setAddress(connectedAddress); setDiscovery(null); }}
                  className="text-xs font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Use my connected wallet
                </button>
              )}
            </div>
            <p className="mt-3 text-center text-[11px] text-muted-foreground">
              Paste a contract to scan immediately, or a wallet to discover related contracts across networks.
            </p>
          </div>

          {aiAvailable === false && (
            <div className="mx-auto mt-4 max-w-[620px] rounded-lg border border-border bg-card px-4 py-3 text-left text-xs leading-relaxed text-muted-foreground">
              AI review is not set up on this ChainRivals server, so scans show the contract&apos;s verification and proxy details but no security score.
            </div>
          )}

          {discoveryLoading && (
            <div className="mx-auto mt-6 max-w-[620px] rounded-lg border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">
              Mapping wallet → contracts across supported networks…
            </div>
          )}

          {discovery && !discoveryLoading && (
            <ContractDiscoveryPanel
              report={discovery}
              selected={selectedContracts}
              onSelectedChange={setSelectedContracts}
              onScanSelected={scanSelectedBatch}
              onScanOne={scanOneDiscovered}
              scanning={isScanning}
              batchProgress={batchProgress}
            />
          )}
        </section>
      )}

      {scanState === "scanning" && (
        <section className="animate-text-reveal flex flex-col items-center px-[var(--page-gutter)] py-12 sm:py-16">
          <div className="mb-6 h-0.5 w-full max-w-md rounded-full" style={{ background: colors.gradient }} />
          <div className="mb-1 max-w-md break-all text-center font-mono text-xs text-muted-foreground">{scanned}</div>
          <div className="mb-4 text-center text-sm text-primary">{stepMsg}</div>
          <div className="mb-6 h-1 w-full max-w-md overflow-hidden rounded-full bg-card">
            <div
              className="h-full rounded-full transition-[width] duration-500 ease-out"
              style={{ width: `${progress}%`, background: colors.gradient }}
            />
          </div>
          <div className="flex w-full max-w-md flex-col gap-0.5">
            {SCAN_STEPS_LIST.map((s, i) => (
              <div
                key={i}
                className={cn(
                  "flex items-center gap-2.5 py-1 text-xs",
                  i < step && "text-muted-foreground",
                  i === step && "text-primary",
                  i > step && "text-muted-foreground/40",
                )}
              >
                <span className="flex size-4 shrink-0 items-center justify-center">
                  {i < step ? <Check className="size-3.5 text-safe" aria-hidden /> : i === step ? <ChevronRight className="size-3.5 text-primary" aria-hidden /> : null}
                </span>
                {s}
              </div>
            ))}
          </div>
        </section>
      )}

      {scanState === "batch_results" && batchResults.length > 0 && (
        <section ref={resultsRef} className="animate-text-reveal px-[var(--page-gutter)] py-8 sm:py-12">
          <div className="mx-auto max-w-[900px]">
            <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="mb-1 font-mono text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">Batch security report</p>
                <h2 className="text-title text-foreground">{batchResults.length} contracts scanned</h2>
              </div>
              <div className="flex flex-wrap gap-2">
                {discovery && (
                  <SecondaryBtn onClick={() => { setScanState("idle"); setResult(null); }}>
                    Back to discovery
                  </SecondaryBtn>
                )}
                <SecondaryBtn onClick={() => { setScanState("idle"); setResult(null); setBatchResults([]); setAddress(""); setDiscovery(null); }}>
                  New scan
                </SecondaryBtn>
              </div>
            </div>
            <div className="mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-4">
              {[
                { l: "Scanned", n: batchResults.length, c: colors.primaryHex },
                { l: "Avg score", n: Math.round(batchResults.reduce((s, r) => s + r.score, 0) / batchResults.length), c: colors.safeHex },
                { l: "Critical+", n: batchResults.reduce((s, r) => s + r.issues.filter((i: any) => i.severity === "critical" || i.severity === "high").length, 0), c: "#f87171" },
                { l: "Unverified", n: batchResults.filter((r) => !r.source || r.contractName === "Unverified").length, c: "#fde047" },
              ].map((s) => (
                <div key={s.l} className="bg-background px-2 py-3.5 text-center">
                  <div className="mb-1 font-display text-xl font-bold leading-none" style={{ color: s.c }}>{s.n}</div>
                  <div className="font-mono text-[10px] text-muted-foreground">{s.l}</div>
                </div>
              ))}
            </div>
            <div className="flex flex-col gap-2">
              {batchResults
                .slice()
                .sort((a, b) => a.score - b.score)
                .map((r) => (
                  <button
                    key={`${r.chainId || r.chain}:${r.address}`}
                    type="button"
                    onClick={() => { setResult(r); setScanState("results"); setTab("issues"); }}
                    className="flex flex-col gap-1 rounded-lg border border-border bg-card px-4 py-3 text-left transition-colors hover:bg-foreground/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:items-center sm:justify-between"
                  >
                    <span className="min-w-0">
                      <span className="block font-mono text-xs text-foreground">
                        {r.contractName || "Unknown"} · {r.address}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {r.chain} · {r.overallRisk} · {r.issues.length} issue(s)
                      </span>
                    </span>
                    <span className="font-display text-lg font-bold" style={{ color: scoreCol(r.score) }}>
                      {r.score}
                    </span>
                  </button>
                ))}
            </div>
          </div>
        </section>
      )}

      {scanState === "error" && (
        <section ref={errorRef} className="px-[var(--page-gutter)] py-14 text-center" role="alert">
          <div className="mx-auto max-w-md">
            <div className="mb-2 font-mono text-xs font-semibold uppercase tracking-widest text-destructive">
              {errCode === "ai_unavailable" ? "No AI review on this server" : errCode === "lookup_failed" ? "Could not look up this contract" : "Scan failed"}
            </div>
            <div className="mb-4 text-sm leading-relaxed text-muted-foreground">{err}</div>
            {errCode === "ai_unavailable" && evidence && (
              <div className="mb-6 rounded-lg border border-border bg-card px-4 py-3 text-left text-sm">
                <div className="mb-2 font-mono text-[11px] uppercase tracking-widest text-muted-foreground">What we could check</div>
                <ul className="space-y-1 text-foreground">
                  <li>Source code: {evidence.verified ? "verified and published" : "not verified, so its logic cannot be reviewed"}</li>
                  {evidence.name && <li>Contract name: {evidence.name}</li>}
                  {evidence.compiler && <li>Compiler: {evidence.compiler}</li>}
                  <li>Upgradeable proxy: {evidence.proxy ? "yes (its owner can change the code behind this address)" : "no"}</li>
                  {evidence.note && <li className="text-muted-foreground">{evidence.note}</li>}
                </ul>
                <p className="mt-3 text-xs text-muted-foreground">No security score was given: a score needs the AI review. Nothing was charged to your monthly scans.</p>
              </div>
            )}
            <SecondaryBtn onClick={() => { setScanState("idle"); setResult(null); }}>Try again</SecondaryBtn>
          </div>
        </section>
      )}

      {scanState === "results" && result && (() => {
        const resultChainId = CHAINS.find((c) => c.name === result.chain)?.id;
        const isDifferentChain = resultChainId != null && resultChainId !== chainId;
        const selectedChain = CHAINS.find((c) => c.id === chainId);
        const selectedChainName = selectedChain?.name ?? "this chain";
        const unverified = !result.source || result.contractName === "Unverified";
        return (
          <section ref={resultsRef} className="animate-text-reveal px-[var(--page-gutter)] py-8 sm:py-12">
            <div className="mx-auto max-w-[900px]">
              <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="mb-1 font-mono text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">Security report</p>
                  <h2 className="text-title text-foreground">Contract analysis</h2>
                </div>
                <SecondaryBtn onClick={() => { setScanState("idle"); setResult(null); setBatchResults([]); setAddress(""); setDiscovery(null); }}>
                  New scan
                </SecondaryBtn>
              </div>

              <div className="mb-5">
                <EcosystemChainPicker
                  ecosystem={ecosystem}
                  chainId={chainId}
                  onChange={(eco, cid) => { setEcosystem(eco); setChainId(cid); }}
                />
              </div>

              {isDifferentChain && (
                <div className="mb-5 flex flex-col gap-3 rounded-lg border border-primary/30 bg-primary/[0.06] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm text-foreground">
                    Results are for <strong>{result.chain}</strong>. Scan this address on <strong>{selectedChainName}</strong>?
                  </p>
                  <PrimaryBtn onClick={() => doScan(result.address)} style={{ padding: "8px 14px", fontSize: 11 }}>
                    Re-scan on {selectedChain?.short ?? selectedChainName}
                  </PrimaryBtn>
                </div>
              )}

              {unverified && (
                <div className="mb-5 rounded-lg border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-sm text-amber-100/90">
                  <span className="font-semibold text-amber-200">Unverified source.</span>{" "}
                  Score and findings are limited because verified source was not available on this explorer. Treat as incomplete evidence, not a definitive risk verdict.
                </div>
              )}

              <div className="mb-6 grid grid-cols-1 gap-6 sm:grid-cols-[1fr_auto] sm:items-start">
                <div className="min-w-0">
                  <div className="mb-2 break-all font-mono text-[11px] text-muted-foreground">
                    {result.address} · {result.chain}
                  </div>
                  <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>{result.contractName}{result.contractType ? ` · ${result.contractType}` : ""}</span>
                    {result.proxy && <SevBadge sev="info" />}
                    {result.proxy && <span className="font-mono text-[10px] uppercase tracking-wider">Proxy</span>}
                  </div>
                  <div className="mb-3 font-display text-xl font-bold sm:text-2xl" style={{ color: scoreCol(result.score) }}>
                    {riskLbl(result.score)}
                  </div>
                  <p className="max-w-xl text-sm leading-relaxed text-foreground/90">{result.summary}</p>
                </div>
                <div className="flex flex-col items-center gap-3">
                  <ScoreArc score={result.score} />
                  {isPro && (
                    <button
                      type="button"
                      onClick={() => {
                        const blob = new Blob([JSON.stringify(result, null, 2)], { type: "application/json" });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = `scan-${result.address.slice(0, 10)}.json`;
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
                      className="rounded-lg border border-primary/25 bg-primary/10 px-3.5 py-2 font-mono text-[11px] font-semibold text-primary transition-colors hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Export JSON
                    </button>
                  )}
                  <PrimaryBtn onClick={startDeepResearch} disabled={researchState === "running"} style={{ padding: "8px 14px", fontSize: 11 }}>
                    {researchState === "running" ? "Researching…" : "Run deep research"}
                  </PrimaryBtn>
                </div>
              </div>

              <div className="mb-6 grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-5">
                {[
                  { n: crit, l: "Critical", c: "#fca5a5" },
                  { n: high, l: "High", c: "#fdba74" },
                  { n: med, l: "Medium", c: "#fde047" },
                  { n: unp, l: "Unpatched", c: "#f87171" },
                  { n: pat, l: "Patched", c: colors.safeHex },
                ].map((s) => (
                  <div key={s.l} className="bg-background px-2 py-3.5 text-center sm:px-3">
                    <div className="mb-1 font-display text-xl font-bold leading-none sm:text-2xl" style={{ color: s.c }}>{s.n}</div>
                    <div className="font-mono text-[10px] text-muted-foreground">{s.l}</div>
                  </div>
                ))}
              </div>

              <div className="mb-6 rounded-lg border border-border bg-primary/[0.04] p-4">
                <div className="mb-2 font-mono text-[10px] font-bold uppercase tracking-widest text-primary">Security research cell</div>
                <p className="text-xs leading-relaxed text-muted-foreground sm:text-[13px]">
                  Independent specialists assess vulnerability patterns, threat patterns, and evidence quality; a critic removes unsupported claims. Read-only analysis only.
                </p>
                {researchState === "error" && <p className="mt-3 text-xs text-red-400">{researchError}</p>}
                {researchState === "done" && research && (
                  <div className="mt-4 grid gap-2.5">
                    <p className="text-xs leading-relaxed text-foreground sm:text-[13px]">
                      <strong>Independent verdict:</strong> {research.review?.verdict || "needs-human-review"} — {research.review?.summary}
                    </p>
                    <p className="font-mono text-[11px] text-muted-foreground">
                      Evidence grade: <strong className="text-foreground">{research.provenance?.evidenceGrade || "D"}</strong>
                      {" · "}
                      Reviewer confidence: <strong className="text-foreground">{research.review?.confidence ?? 0}%</strong>
                    </p>
                    {(research.review?.priorityFindings || []).slice(0, 3).map((finding: any, i: number) => (
                      <div key={i} className="rounded-lg border border-border bg-background px-3 py-2.5 text-xs leading-relaxed text-foreground sm:text-[13px]">
                        <strong className={finding.severity === "critical" || finding.severity === "high" ? "text-red-400" : "text-primary"}>
                          {finding.severity?.toUpperCase() || "INFO"}
                        </strong>
                        {" · "}{finding.title}
                        <br />
                        <span className="text-muted-foreground">{finding.evidence}</span>
                        <br />
                        Action: {finding.action}
                      </div>
                    ))}
                    {(research.provenance?.evidenceGaps || []).length > 0 && (
                      <p className="font-mono text-[11px] text-muted-foreground">
                        Evidence gaps: {research.provenance.evidenceGaps.join("; ")}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="mb-5 flex gap-0 overflow-x-auto border-b border-border" role="tablist">
                {([["issues", `Issues (${result.issues.length})`], ["positives", `Positives (${result.positives.length})`], ["code", "Evidence"]] as const).map(([id, lbl]) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={tab === id}
                    onClick={() => setTab(id)}
                    className={cn(
                      "min-h-11 shrink-0 border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors sm:px-5",
                      tab === id
                        ? "border-primary text-primary"
                        : "border-transparent text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              {tab === "issues" && (result.issues.length === 0
                ? (
                  <div className="flex items-center justify-center gap-2 py-10 text-sm text-safe">
                    <Check className="size-4" aria-hidden /> No issues detected
                  </div>
                )
                : result.issues.map((i: any) => <IssueCard key={i.id} issue={i} />)
              )}

              {tab === "positives" && (
                <div className="surface-card py-2">
                  {result.positives.map((p: string, i: number) => (
                    <div key={i} className="flex items-start gap-2.5 border-b border-border/60 px-4 py-3 last:border-0">
                      <Check className="mt-0.5 size-3.5 shrink-0 text-safe" aria-hidden />
                      <span className="text-sm text-foreground">{p}</span>
                    </div>
                  ))}
                  {result.positives.length === 0 && (
                    <div className="px-4 py-8 text-center text-sm text-muted-foreground">No positives recorded.</div>
                  )}
                </div>
              )}

              {tab === "code" && (result.source
                ? (
                  <pre className="data-scroll max-h-[520px] overflow-auto whitespace-pre-wrap break-all rounded-lg border border-border bg-background p-4 font-mono text-[11px] leading-relaxed text-foreground sm:p-5">
                    {result.source.slice(0, 20000)}
                  </pre>
                )
                : (
                  <div className="py-10 text-center text-sm text-muted-foreground">
                    Source not verified on this chain&apos;s explorer
                  </div>
                )
              )}
            </div>
          </section>
        );
      })()}

      {showMarketing && (
        <>
          <section className="border-t border-border px-[var(--page-gutter)] py-12 text-center sm:py-16" style={{ background: "var(--hero-gradient)" }}>
            <div className="mb-2 font-display text-lg font-bold text-foreground sm:text-xl">Smart contract security statistics</div>
            <div className="mb-10 text-xs text-muted-foreground sm:text-sm">Industry-wide: over $13B lost to smart contract exploits since 2020</div>
            <div className="flex flex-wrap justify-center gap-10 sm:gap-16">
              {[
                { v: "$13B+", c: colors.safeHex, l: "Industry Losses" },
                { v: "20+", c: "hsl(var(--foreground))", l: "Chains Supported" },
                { v: "AI", c: colors.primaryHex, l: "Powered Analysis" },
              ].map((s) => (
                <div key={s.l}>
                  <div className="mb-1.5 font-display text-3xl font-bold sm:text-4xl" style={{ color: s.c }}>{s.v}</div>
                  <div className="text-[11px] text-muted-foreground">{s.l}</div>
                </div>
              ))}
            </div>
          </section>

          <section className="px-[var(--page-gutter)] py-10 sm:py-12">
            <div className="surface-card mx-auto max-w-[800px] p-5 sm:p-7">
              <div className="mb-4 flex items-center gap-3">
                <Logo size={28} />
                <span className="font-display text-base font-bold text-foreground">About ChainRivals</span>
              </div>
              <p className="mb-3.5 text-sm leading-relaxed text-muted-foreground">
                ChainRivals uses AI to analyze verified contract source code for common vulnerabilities including reentrancy,
                access control issues, oracle manipulation, and flash loan vectors. Results are intended to surface potential risks.
              </p>
              <p className="text-sm leading-relaxed">
                <span className="font-semibold text-primary">Disclaimer:</span>{" "}
                <span className="text-muted-foreground">
                  This tool does not replace a formal audit. A negative result does not guarantee security,
                  and findings should be verified by qualified auditors before production deployment.
                </span>
              </p>
            </div>
          </section>
        </>
      )}

      <UpgradeLimitModal open={upgradeLimitOpen} onOpenChange={setUpgradeLimitOpen} limitType={upgradeLimitType} />
    </>
  );
}
