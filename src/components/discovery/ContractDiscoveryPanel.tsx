"use client";

import { CHAINS_BY_ID } from "@/lib/constants";
import type { DiscoveryReport, RelatedProgram, ContractRelationKind } from "@/adapters/types";
import { PrimaryBtn, SecondaryBtn, Spinner } from "@/components/shared-ui";
import { cn } from "@/lib/utils";

const RELATION_LABEL: Record<ContractRelationKind, string> = {
  owns: "Owns / controls",
  deployed: "Deployed by",
  factory_created: "Factory-created",
  proxy_implementation: "Proxy implementation",
  self: "Submitted address",
  interacted: "Interacted with",
};

const RELATION_HINT: Record<ContractRelationKind, string> = {
  owns: "owner()/admin() on-chain match — high confidence",
  deployed: "Creation txs / creator index — high confidence",
  factory_created: "Internal CREATE/CREATE2 — not ownership",
  proxy_implementation: "Explorer-reported implementation",
  self: "Address has code on this chain",
  interacted: "Tx counterparty only — not ownership",
};

function contractKey(c: RelatedProgram) {
  return `${c.chainId}:${c.address.toLowerCase()}`;
}

interface ContractDiscoveryPanelProps {
  report: DiscoveryReport;
  selected: Set<string>;
  onSelectedChange: (next: Set<string>) => void;
  onScanSelected: () => void;
  onScanOne: (contract: RelatedProgram) => void;
  scanning?: boolean;
  batchProgress?: { current: number; total: number } | null;
}

export function ContractDiscoveryPanel({
  report,
  selected,
  onSelectedChange,
  onScanSelected,
  onScanOne,
  scanning = false,
  batchProgress = null,
}: ContractDiscoveryPanelProps) {
  const eligible = report.contracts.filter((c) => c.scanEligible);
  const allEligibleSelected = eligible.length > 0 && eligible.every((c) => selected.has(contractKey(c)));

  function toggle(c: RelatedProgram) {
    if (!c.scanEligible) return;
    const key = contractKey(c);
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onSelectedChange(next);
  }

  function selectAllEligible() {
    if (allEligibleSelected) {
      onSelectedChange(new Set());
      return;
    }
    onSelectedChange(new Set(eligible.map(contractKey)));
  }

  const byRelation = (kind: ContractRelationKind) =>
    report.contracts.filter((c) => c.relation === kind);

  const sections: ContractRelationKind[] = [
    "owns",
    "deployed",
    "factory_created",
    "proxy_implementation",
    "self",
    "interacted",
  ];

  return (
    <div className="mx-auto mt-6 w-full max-w-[720px] rounded-lg border border-border bg-card">
      <div className="border-b border-border px-4 py-3.5">
        <div className="text-sm font-semibold text-foreground">Discovered contracts</div>
        <div className="mt-1 text-xs text-muted-foreground">
          {report.contracts.length} related · {eligible.length} eligible to scan · wallet{" "}
          <span className="font-mono">{report.wallet}</span>
        </div>
        {batchProgress && (
          <div className="mt-2 text-xs text-primary">
            Batch scan {batchProgress.current}/{batchProgress.total}…
          </div>
        )}
      </div>

      {report.coverage.length > 0 && (
        <div className="flex flex-wrap gap-1.5 border-b border-border px-4 py-2.5">
          {report.coverage.map((c) => (
            <span
              key={c.chainId}
              className={cn(
                "rounded-md px-2 py-0.5 font-mono text-[10px] uppercase tracking-wide",
                c.status === "ok" && "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
                c.status === "partial" && "bg-amber-500/10 text-amber-700 dark:text-amber-400",
                (c.status === "unavailable" || c.status === "skipped") && "bg-muted text-muted-foreground",
              )}
              title={c.note}
            >
              {CHAINS_BY_ID[c.chainId]?.short ?? c.chainName}: {c.status}
              {typeof c.contractCount === "number" ? ` (${c.contractCount})` : ""}
            </span>
          ))}
        </div>
      )}

      {report.contracts.length === 0 ? (
        <div className="px-4 py-8 text-center text-sm text-muted-foreground">
          No related contracts found on the probed networks.
          {report.limitations[0] ? ` ${report.limitations[0]}` : ""}
        </div>
      ) : (
        <div className="flex flex-col gap-4 px-4 py-4">
          <div className="flex flex-wrap items-center gap-2">
            <SecondaryBtn onClick={selectAllEligible} disabled={scanning || eligible.length === 0} style={{ padding: "8px 14px" }}>
              {allEligibleSelected ? "Clear selection" : "Select all eligible"}
            </SecondaryBtn>
            <PrimaryBtn
              onClick={onScanSelected}
              disabled={scanning || selected.size === 0}
              style={{ padding: "8px 14px" }}
            >
              {scanning ? (
                <>
                  <Spinner size={14} color="currentColor" /> Scanning…
                </>
              ) : (
                `Scan selected (${selected.size})`
              )}
            </PrimaryBtn>
          </div>

          {sections.map((kind) => {
            const rows = byRelation(kind);
            if (!rows.length) return null;
            return (
              <div key={kind} className="flex flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="font-mono text-[10px] font-bold uppercase tracking-widest text-primary">
                    {RELATION_LABEL[kind]} ({rows.length})
                  </div>
                  <div className="text-[10px] text-muted-foreground">{RELATION_HINT[kind]}</div>
                </div>
                {rows.map((c) => {
                  const key = contractKey(c);
                  const chain = CHAINS_BY_ID[c.chainId];
                  return (
                    <div
                      key={key}
                      className={cn(
                        "flex flex-col gap-2 rounded-lg border px-3 py-2.5 sm:flex-row sm:items-center",
                        c.scanEligible ? "border-border bg-background/40" : "border-dashed border-border/70 opacity-70",
                      )}
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
                        <input
                          type="checkbox"
                          className="mt-1"
                          checked={selected.has(key)}
                          disabled={!c.scanEligible || scanning}
                          onChange={() => toggle(c)}
                          aria-label={`Select ${c.address}`}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block break-all font-mono text-xs text-foreground">
                            {c.name ? `${c.name} · ` : ""}
                            {c.address}
                          </span>
                          <span className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[10px] text-muted-foreground">
                            <span>{chain?.name ?? c.chainId}</span>
                            <span>· {c.confidence} confidence</span>
                            {typeof c.depth === "number" && c.depth > 0 && <span>· depth {c.depth}</span>}
                            {c.verified === true && <span>· verified</span>}
                            {c.verified === false && <span>· unverified</span>}
                            {c.proxy && <span>· proxy</span>}
                            {typeof c.txCount === "number" && <span>· {c.txCount} txs</span>}
                            {!c.scanEligible && c.ineligibleReason && <span>· {c.ineligibleReason}</span>}
                          </span>
                          <span className="mt-0.5 block text-[10px] text-muted-foreground/80">{c.evidence}</span>
                        </span>
                      </label>
                      <SecondaryBtn
                        onClick={() => onScanOne(c)}
                        disabled={!c.scanEligible || scanning}
                        style={{ padding: "6px 12px", fontSize: 11 }}
                      >
                        Scan
                      </SecondaryBtn>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}

      {report.limitations.length > 0 && (
        <div className="border-t border-border px-4 py-3">
          <div className="font-mono text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
            Coverage &amp; limitations
          </div>
          <ul className="mt-1 list-inside list-disc text-[11px] text-muted-foreground">
            {report.limitations.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export { contractKey };
