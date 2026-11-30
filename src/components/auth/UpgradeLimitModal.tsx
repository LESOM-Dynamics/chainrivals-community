import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { PrimaryBtn, SecondaryBtn } from "@/components/shared-ui";
import { useAuth } from "@/contexts/AuthContext";
import { useUsage } from "@/hooks/use-usage";
import { openBilling } from "@/lib/billing";
import { USAGE_LIMITS } from "@/lib/constants";

interface UpgradeLimitModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  limitType: "scan" | "ai";
}

export function UpgradeLimitModal({ open, onOpenChange, limitType }: UpgradeLimitModalProps) {
  const { openAuthDialog, isAnonymous } = useAuth();
  const { isPro, billingEnabled } = useUsage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isScan = limitType === "scan";

  async function upgrade() {
    setBusy(true); setError("");
    const message = await openBilling("checkout");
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
            Free tier includes {USAGE_LIMITS.free.scans} scans and {USAGE_LIMITS.free.aiAnalyses} AI analyses per month.
            Pro gives you {USAGE_LIMITS.pro.scans} scans and {USAGE_LIMITS.pro.aiAnalyses} AI analyses, plus live intel refresh.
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
          ) : isPro ? (
            <>
              <p className="text-xs text-foreground">You have used this month&apos;s Pro quota. It resets on the 1st (UTC).</p>
              <div className="flex gap-2"><SecondaryBtn onClick={() => onOpenChange(false)}>Close</SecondaryBtn></div>
            </>
          ) : billingEnabled ? (
            <>
              <p className="text-xs text-foreground">Upgrade to Pro to unlock more scans and AI analyses every month.</p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <SecondaryBtn onClick={() => onOpenChange(false)}>Maybe later</SecondaryBtn>
                <PrimaryBtn onClick={upgrade} disabled={busy}>{busy ? "Opening checkout…" : "Upgrade to Pro"}</PrimaryBtn>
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
