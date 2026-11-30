import Link from "next/link";
import { useRouter } from "next/navigation";
import { History as HistoryIcon } from "lucide-react";
import { short, scoreCol } from "@/lib/helpers";
import { useToast } from "@/contexts/ToastContext";
import { useScanHistory } from "@/hooks/use-scan-storage";
import { SectionHead, SecondaryBtn, EmptyState } from "@/components/shared-ui";
import { colors } from "@/design-system/tokens";

export default function History() {
  const router = useRouter();
  const toast = useToast();
  const { hist, clearHistory } = useScanHistory();

  return (
    <div className="page-container animate-text-reveal py-8 sm:py-12">
      <div className="mx-auto max-w-content">
        <SectionHead title="Scan History" sub="Your recent contract scans" />

        {hist.length === 0 ? (
          <EmptyState
            title="No history yet"
            description="Your recent contract scans will show up here."
            action={
              <Link
                href="/"
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-5 py-2.5 text-[13px] font-bold uppercase tracking-wider text-primary-foreground"
                style={{ background: colors.gradient }}
              >
                Check Contract
              </Link>
            }
          />
        ) : (
          <>
            {/* Mobile card list */}
            <div className="flex flex-col gap-3 sm:hidden">
              {hist.map((e, i) => (
                <button
                  key={e.address + (e.scannedAt ?? "") + i}
                  type="button"
                  onClick={() => router.push("/")}
                  className="surface-card flex w-full items-start gap-3 p-4 text-left transition-colors hover:bg-foreground/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                    <HistoryIcon className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="mb-0.5 truncate font-display text-sm font-semibold text-foreground">
                      {e.name || short(e.address)}
                    </div>
                    <div className="font-mono text-[10px] text-muted-foreground">
                      {short(e.address)} · {e.chain}
                    </div>
                    <div className="mt-2 font-mono text-[10px] text-muted-foreground">
                      {e.scannedAt ? new Date(e.scannedAt).toLocaleDateString() : "—"}
                    </div>
                  </div>
                  <div className="font-display text-lg font-bold" style={{ color: scoreCol(e.score) }}>
                    {e.score}
                  </div>
                </button>
              ))}
            </div>

            {/* Desktop table */}
            <div className="surface-card hidden overflow-hidden sm:block">
              <div className="grid grid-cols-[1fr_110px_80px_110px] gap-0 border-b border-border px-5 py-2.5 font-mono text-[9px] font-bold uppercase tracking-wider text-muted-foreground">
                <div>Contract</div>
                <div>Chain</div>
                <div className="text-center">Score</div>
                <div>Date</div>
              </div>
              {hist.map((e, i) => (
                <button
                  key={e.address + (e.scannedAt ?? "") + i}
                  type="button"
                  onClick={() => router.push("/")}
                  className="grid w-full grid-cols-[1fr_110px_80px_110px] items-center gap-0 border-b border-border/60 px-5 py-3 text-left transition-colors last:border-b-0 hover:bg-foreground/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <div className="min-w-0">
                    <div className="mb-0.5 truncate font-display text-[13px] font-semibold text-foreground">
                      {e.name || short(e.address)}
                    </div>
                    <div className="font-mono text-[10px] text-muted-foreground">{short(e.address)}</div>
                  </div>
                  <div className="font-mono text-[11px] text-muted-foreground">{e.chain}</div>
                  <div className="text-center font-display text-base font-bold" style={{ color: scoreCol(e.score) }}>
                    {e.score}
                  </div>
                  <div className="text-center font-mono text-[11px] text-muted-foreground">
                    {e.scannedAt ? new Date(e.scannedAt).toLocaleDateString() : "—"}
                  </div>
                </button>
              ))}
            </div>

            <div className="mt-4 flex justify-end">
              <SecondaryBtn
                onClick={async () => {
                  await clearHistory();
                  toast("History cleared.", "info");
                }}
              >
                Clear History
              </SecondaryBtn>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
