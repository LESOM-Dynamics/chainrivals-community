import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { PrimaryBtn, SecondaryBtn } from "@/components/shared-ui";
import { useAuth } from "@/contexts/AuthContext";
import { useUsage } from "@/hooks/use-usage";
import { openBilling } from "@/lib/billing";
import { PLANS } from "@/lib/pricing";

interface UpgradeLimitModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  limitType: "scan" | "ai";
}

export function UpgradeLimitModal({ open, onOpenChange, limitType }: UpgradeLimitModalProps) {
  const { openAuthDialog, isAnonymous } = useAuth();
  const { isPro, tier, planName, billingEnabled } = useUsage();
  const next = tier === "pro" ? PLANS.protocol : PLANS.pro;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isScan = limitType === "scan";

  async function upgrade() {
    setBusy(true); setError("");
    const message = await openBilling("checkout", { plan: next.id === "protocol" ? "protocol" : "pro" });
    if (message) { setError(message); setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-5 sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle className="font-display text-foreground">
            {isScan ? "Monthly scan limit reached" : "Monthly AI analysis limit reached"}
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
            Free includes {PLANS.free.limits.scans} scans and {PLANS.free.limits.aiAnalyses} AI analyses per month.
            Pro (${PLANS.pro.monthly}/mo) gives you {PLANS.pro.limits.scans} scans and {PLANS.pro.limits.aiAnalyses} AI analyses;
            Protocol (${PLANS.protocol.monthly}/mo) gives you {PLANS.protocol.limits.scans} and {PLANS.protocol.limits.aiAnalyses}.{" "}
            <a href="/pricing" className="text-primary underline underline-offset-2">Compare plans</a>
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {isAnonymous ? (
            <>
              <p className="text-xs text-foreground">
                Sign in with email or a wallet to get your own monthly limits
                {billingEnabled ? ", or upgrade to Pro for higher ones" : ""}.
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <SecondaryBtn onClick={() => onOpenChange(false)}>Maybe later</SecondaryBtn>
                <PrimaryBtn onClick={() => { onOpenChange(false); openAuthDialog("signin"); }}>Sign in</PrimaryBtn>
              </div>
            </>
          ) : isPro && tier !== "pro" ? (
            <>
              <p className="text-xs text-foreground">You have used this month&apos;s {planName} quota. It resets on the 1st (UTC).</p>
              <div className="flex gap-2"><SecondaryBtn onClick={() => onOpenChange(false)}>Close</SecondaryBtn></div>
            </>
          ) : billingEnabled ? (
            <>
              <p className="text-xs text-foreground">
                {tier === "pro"
                  ? "You have used this month's Pro quota. Protocol raises every limit tenfold."
                  : "Upgrade to unlock more scans, AI analyses and monitored contracts every month."}
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <SecondaryBtn onClick={() => onOpenChange(false)}>Maybe later</SecondaryBtn>
                <PrimaryBtn onClick={upgrade} disabled={busy}>{busy ? "Opening checkout…" : `Upgrade to ${next.name}`}</PrimaryBtn>
              </div>
              {error && <p className="text-[11px] text-red-400">{error}</p>}
            </>
          ) : (
            <>
              <p className="text-xs text-foreground">Your limits reset on the 1st of next month (UTC).</p>
              <div className="flex gap-2"><SecondaryBtn onClick={() => onOpenChange(false)}>Close</SecondaryBtn></div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
