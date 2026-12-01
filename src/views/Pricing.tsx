"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import { SectionHead } from "@/components/shared-ui";
import { useAuth } from "@/contexts/AuthContext";
import { useUsage } from "@/hooks/use-usage";
import { openBilling } from "@/lib/billing";
import { cloudBaseUrl, getEdition, investigatorSalesUrl, isCloudEdition } from "@/lib/edition";
import { INVESTIGATOR_PRICING, PLANS, formatUsd, tierRank, type BillingInterval, type PlanDefinition, type PurchasablePlan } from "@/lib/pricing";
import { cn } from "@/lib/utils";

const ORDER = [PLANS.free, PLANS.pro, PLANS.protocol, PLANS.enterprise];

function priceLabel(plan: PlanDefinition, interval: BillingInterval) {
  if (plan.monthly === null) return { main: "Custom", sub: "Annual contract" };
  if (plan.monthly === 0) return { main: "$0", sub: "Free forever" };
  if (interval === "year" && plan.yearlyPerMonth) {
    return { main: `${formatUsd(plan.yearlyPerMonth)}/mo`, sub: `${formatUsd(plan.yearlyPerMonth * 12)} billed yearly` };
  }
  return { main: `${formatUsd(plan.monthly)}/mo`, sub: "Billed monthly" };
}

export default function Pricing() {
  const { isAnonymous, openAuthDialog } = useAuth();
  const { tier, billingEnabled } = useUsage();
  const [interval, setInterval] = useState<BillingInterval>("year");
  const [busy, setBusy] = useState<PurchasablePlan | null>(null);
  const [error, setError] = useState("");
  const community = getEdition() === "community";

  async function buy(plan: PurchasablePlan) {
    if (isAnonymous) return openAuthDialog("signin");
    setBusy(plan);
    setError("");
    const message = await openBilling(tier === "free" ? "checkout" : "portal", { plan, interval });
    if (message) {
      setError(message);
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-10" data-tour="page-pricing">
      <SectionHead
        title="Plans"
        sub="WatchTower is open source and free to self-host. ChainRivals Cloud runs it for you, with monitoring, AI analysis and sandboxed proofs of concept included."
        right={
          <div className="inline-flex rounded-lg border border-border p-0.5 font-mono text-[11px]" role="group" aria-label="Billing interval">
            {(["month", "year"] as const).map((i) => (
              <button
                key={i}
                type="button"
                onClick={() => setInterval(i)}
                aria-pressed={interval === i}
                className={cn("rounded-md px-3 py-1.5", interval === i ? "bg-primary text-primary-foreground" : "text-muted-foreground")}
              >
                {i === "month" ? "Monthly" : "Yearly (save ~20%)"}
              </button>
            ))}
          </div>
        }
      />

      {community && !billingEnabled && (
        <p className="mb-6 rounded-lg border border-border bg-card px-4 py-3 font-mono text-[11px] text-muted-foreground">
          This is a self-hosted install without billing: its operator sets the limits. The plans below are for ChainRivals Cloud —{" "}
          <a className="text-primary underline underline-offset-2" href={`${cloudBaseUrl()}/pricing`} target="_blank" rel="noopener noreferrer">
            open Cloud
          </a>
          .
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {ORDER.map((plan) => {
          const price = priceLabel(plan, interval);
          const current = plan.id === tier && !isAnonymous;
          const canBuy = plan.selfServe && billingEnabled && tierRank(plan.id) > tierRank(tier);
          return (
            <div
              key={plan.id}
              className={cn("flex flex-col rounded-xl border bg-card p-5", plan.id === "protocol" ? "border-primary/50" : "border-border")}
            >
              <div className="mb-1 flex items-center justify-between">
                <h3 className="font-display text-lg text-foreground">{plan.name}</h3>
                {plan.id === "protocol" && <span className="rounded bg-primary/15 px-2 py-0.5 font-mono text-[10px] text-primary">For live protocols</span>}
              </div>
              <p className="mb-4 min-h-10 text-[12px] leading-relaxed text-muted-foreground">{plan.blurb}</p>
              <div className="mb-1 font-display text-2xl text-foreground">{price.main}</div>
              <div className="mb-4 font-mono text-[10px] text-muted-foreground">{price.sub}</div>
              <ul className="mb-5 flex-1 space-y-1.5 text-[12px] text-foreground">
                {plan.seats && <li className="flex gap-2"><Check className="mt-0.5 size-3.5 text-primary" aria-hidden />{plan.seats} seat{plan.seats === 1 ? "" : "s"}</li>}
                <li className="flex gap-2"><Check className="mt-0.5 size-3.5 text-primary" aria-hidden />{plan.limits.scans.toLocaleString()} scans / month</li>
                <li className="flex gap-2"><Check className="mt-0.5 size-3.5 text-primary" aria-hidden />{plan.limits.aiAnalyses.toLocaleString()} AI reports, {plan.limits.webResearch.toLocaleString()} deep research</li>
                <li className="flex gap-2"><Check className="mt-0.5 size-3.5 text-primary" aria-hidden />{plan.limits.sandboxRuns.toLocaleString()} sandbox runs</li>
                {plan.features.map((f) => (
                  <li key={f} className="flex gap-2"><Check className="mt-0.5 size-3.5 text-primary" aria-hidden />{f}</li>
                ))}
              </ul>
              {current ? (
                <div className="rounded-lg border border-border py-2 text-center font-mono text-[11px] text-muted-foreground">Your plan</div>
              ) : plan.id === "enterprise" ? (
                <a
                  href={investigatorSalesUrl("enterprise_pricing")}
                  className="rounded-lg border border-border py-2 text-center font-mono text-[11px] font-semibold text-foreground hover:bg-muted/50"
                >
                  Talk to us
                </a>
              ) : canBuy ? (
                <button
                  type="button"
                  onClick={() => buy(plan.id as PurchasablePlan)}
                  disabled={busy !== null}
                  className="rounded-lg bg-primary py-2 font-mono text-[11px] font-bold uppercase tracking-wider text-primary-foreground disabled:opacity-60"
                >
                  {busy === plan.id ? "Opening checkout…" : tier === "free" ? `Get ${plan.name}` : `Switch to ${plan.name}`}
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
      {error && <p className="mt-3 font-mono text-[11px] text-red-400">{error}</p>}

      <div className="mt-8 rounded-xl border border-border bg-card p-5">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-display text-lg text-foreground">Investigator — incident response</h3>
          <span className="font-mono text-[11px] text-muted-foreground">ChainRivals Cloud only</span>
        </div>
        <p className="mb-4 max-w-3xl text-[12px] leading-relaxed text-muted-foreground">
          Fund tracing, freeze-ready intervention packs and a case workbench, with exploit replay in a sandbox. Sold as a retainer so you are
          ready before an incident, or as a one-off pass when you are already in one.
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-border p-4">
            <div className="font-display text-xl text-foreground">{formatUsd(INVESTIGATOR_PRICING.monthly)}/mo</div>
            <div className="font-mono text-[10px] text-muted-foreground">
              Retainer · {INVESTIGATOR_PRICING.seats} seats · {INVESTIGATOR_PRICING.activeCasesPerMonth} active cases/month
            </div>
          </div>
          <div className="rounded-lg border border-border p-4">
            <div className="font-display text-xl text-foreground">{formatUsd(INVESTIGATOR_PRICING.yearly)}/yr</div>
            <div className="font-mono text-[10px] text-muted-foreground">Retainer billed yearly · extra seat {formatUsd(INVESTIGATOR_PRICING.extraSeatMonthly)}/mo</div>
          </div>
          <div className="rounded-lg border border-border p-4">
            <div className="font-display text-xl text-foreground">{formatUsd(INVESTIGATOR_PRICING.incidentPass)}</div>
            <div className="font-mono text-[10px] text-muted-foreground">Incident pass · one case · {INVESTIGATOR_PRICING.incidentPassDays} days</div>
          </div>
        </div>
        <a
          href={isCloudEdition() ? "/investigator" : investigatorSalesUrl("pricing_page")}
          target={isCloudEdition() ? undefined : "_blank"}
          rel={isCloudEdition() ? undefined : "noopener noreferrer"}
          className="mt-4 inline-flex rounded-lg border border-primary/40 px-4 py-2 font-mono text-[11px] font-semibold text-primary hover:bg-primary/10"
        >
          {isCloudEdition() ? "Open Investigator" : "Investigator on ChainRivals Cloud"}
        </a>
      </div>
    </div>
  );
}
