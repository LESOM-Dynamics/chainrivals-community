import Link from "next/link";
import { useRouter } from "next/navigation";
import { Trophy } from "lucide-react";
import { short, scoreCol, riskLbl } from "@/lib/helpers";
import { useToast } from "@/contexts/ToastContext";
import { useLeaderboard } from "@/hooks/use-leaderboard-storage";
import { ScoreArc, SectionHead, SecondaryBtn, EmptyState, Tag } from "@/components/shared-ui";
import { colors } from "@/design-system/tokens";
import { cn } from "@/lib/utils";

export default function Leaderboard() {
  const router = useRouter();
  const toast = useToast();
  const { lb, clearLeaderboard } = useLeaderboard();

  return (
    <div className="page-container animate-text-reveal py-8 sm:py-12">
      <div className="mx-auto max-w-content">
        <SectionHead title="Security Leaderboard" sub="Contracts ranked by AI security score — highest to lowest" />

        {lb.length === 0 ? (
          <EmptyState
            title="No scans yet"
            description="Scan a contract to appear on the leaderboard."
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
              {lb.map((e, i) => (
                <button
                  key={e.address + i}
                  type="button"
                  onClick={() => router.push("/")}
                  className="surface-card flex w-full items-center gap-3 p-4 text-left transition-colors hover:bg-foreground/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <div
                    className={cn(
                      "flex size-9 shrink-0 items-center justify-center rounded-md font-display text-sm font-bold",
                      i === 0 && "bg-primary/15 text-primary",
                      i === 1 && "bg-foreground/10 text-foreground",
                      i === 2 && "bg-amber-400/15 text-amber-300",
                      i > 2 && "bg-foreground/[0.04] text-muted-foreground",
                    )}
                  >
                    {i === 0 ? <Trophy className="size-4" aria-hidden /> : i + 1}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="mb-0.5 truncate font-display text-sm font-semibold text-foreground">
                      {e.name || short(e.address)}
                    </div>
                    <div className="font-mono text-[10px] text-muted-foreground">
                      {short(e.address)} · {e.chain}
                    </div>
                    <div className="mt-2">
                      <Tag color={scoreCol(e.score)}>{riskLbl(e.score).split(" ")[0]}</Tag>
                    </div>
                  </div>
                  <ScoreArc score={e.score} size={56} />
                </button>
              ))}
            </div>

            {/* Desktop table */}
            <div className="surface-card hidden overflow-hidden sm:block">
              <div className="grid grid-cols-[44px_1fr_120px_90px_80px] gap-0 border-b border-border px-5 py-2.5 font-mono text-[9px] font-bold uppercase tracking-wider text-muted-foreground">
                <div className="text-center">#</div>
                <div>Contract</div>
                <div>Chain</div>
                <div className="text-center">Score</div>
                <div className="text-center">Risk</div>
              </div>
              {lb.map((e, i) => (
                <button
                  key={e.address + i}
                  type="button"
                  onClick={() => router.push("/")}
                  className="grid w-full grid-cols-[44px_1fr_120px_90px_80px] items-center gap-0 border-b border-border/60 px-5 py-3.5 text-left transition-colors last:border-b-0 hover:bg-foreground/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <div
                    className={cn(
                      "text-center font-display text-sm font-bold",
                      i === 0 && "text-primary",
                      i === 1 && "text-foreground",
                      i === 2 && "text-amber-300",
                      i > 2 && "text-muted-foreground",
                    )}
                  >
                    {i + 1}
                  </div>
                  <div className="min-w-0">
                    <div className="mb-0.5 truncate font-display text-[13px] font-semibold text-foreground">
                      {e.name || short(e.address)}
                    </div>
                    <div className="font-mono text-[10px] text-muted-foreground">{short(e.address)}</div>
                  </div>
                  <div className="font-mono text-xs text-muted-foreground">{e.chain}</div>
                  <div className="flex justify-center">
                    <ScoreArc score={e.score} size={52} />
                  </div>
                  <div className="flex justify-center">
                    <Tag color={scoreCol(e.score)}>{riskLbl(e.score).split(" ")[0]}</Tag>
                  </div>
                </button>
              ))}
            </div>

            <div className="mt-4 flex justify-end">
              <SecondaryBtn
                onClick={async () => {
                  await clearLeaderboard();
                  toast("Leaderboard cleared.", "info");
                }}
              >
                Clear
              </SecondaryBtn>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
