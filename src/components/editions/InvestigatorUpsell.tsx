"use client";

import { useEffect, useState } from "react";
import { Briefcase, Lock, Network, ShieldAlert, FileText } from "lucide-react";
import { authFetch } from "@/lib/authFetch";
import { SectionHead } from "@/components/shared-ui";
import { getEdition, investigatorSalesUrl } from "@/lib/edition";
import { INVESTIGATOR_PRICING, formatUsd } from "@/lib/pricing";

type Offer = { offer: "retainer" | "incident"; interval?: "month" | "year" };
type Offers = { monthly: boolean; yearly: boolean; incident: boolean };

const CAPABILITIES = [
  { icon: Network, title: "Cross-chain fund tracing", body: "Follow stolen funds across EVM, Solana and more, with attributed entities and bridge hops." },
  { icon: ShieldAlert, title: "Freeze-ready interventions", body: "Issuer, exchange and law-enforcement request packs built for the freeze window." },
  { icon: Briefcase, title: "Case workbench", body: "Timeline, evidence and chain of custody for each incident, with specialist agents." },
  { icon: FileText, title: "Incident reports", body: "Post-mortems and recovery reports your insurers, auditors and users can rely on." },
];

/**
 * Shown when the Investigator module is not available to this user:
 * - self-hosted Community edition (Investigator is Cloud-only), or
 * - Cloud users without an Investigator plan.
 */
export function InvestigatorUpsell({ reason = "edition" }: { reason?: "edition" | "entitlement" }) {
  const community = getEdition() === "community";
  const href = investigatorSalesUrl(reason === "edition" ? "investigator_upsell_self_hosted" : "investigator_upsell_cloud");
  // Cloud only: self-serve Stripe checkout when an Investigator price is configured.
  const selfServe = !community && reason === "entitlement" && process.env.NEXT_PUBLIC_INVESTIGATOR_CHECKOUT === "1";
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [offers, setOffers] = useState<Offers>({ monthly: true, yearly: false, incident: false });

  useEffect(() => {
    if (!selfServe) return;
    authFetch("/api/investigator/billing/checkout")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => data && setOffers(data))
      .catch(() => {});
  }, [selfServe]);

  async function subscribe(choice: Offer) {
    setStarting(true);
    setCheckoutError(null);
    try {
      const res = await authFetch("/api/investigator/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(choice),
      });
      const data = await res.json();
      if (!res.ok || !data.url) throw new Error(data.error || "Checkout is unavailable right now.");
      window.location.assign(data.url);
    } catch (e: any) {
      setCheckoutError(e?.message || "Checkout is unavailable right now.");
      setStarting(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-10" data-tour="page-investigator-upsell">
      <SectionHead
        title="Investigator"
        sub={
          community
            ? "Incident response and fund tracing run on ChainRivals Cloud. Your self-hosted WatchTower keeps detecting threats; escalate an incident when funds move."
            : "Investigator is available on ChainRivals incident-response plans and retainers."
        }
      />

      <div className="mb-6 flex items-center gap-2 rounded-lg border border-primary/25 bg-primary/[0.06] px-4 py-3 font-mono text-[11px] text-primary">
        <Lock className="size-3.5 shrink-0" aria-hidden />
        {community ? "ChainRivals Cloud only — not included in the self-hosted edition." : "Requires an Investigator plan."}
      </div>

      <div className="mb-8 grid gap-3 sm:grid-cols-2">
        {CAPABILITIES.map(({ icon: Icon, title, body }) => (
          <div key={title} className="rounded-lg border border-border bg-card p-4">
            <Icon className="mb-2 size-4 text-primary" aria-hidden />
            <div className="mb-1 text-[13px] font-semibold text-foreground">{title}</div>
            <p className="text-[12px] leading-relaxed text-muted-foreground">{body}</p>
          </div>
        ))}
      </div>

      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        {[
          { key: "monthly", show: offers.monthly, price: `${formatUsd(INVESTIGATOR_PRICING.monthly)}/mo`, note: `Retainer · ${INVESTIGATOR_PRICING.seats} seats · ${INVESTIGATOR_PRICING.activeCasesPerMonth} active cases/month`, cta: "Start retainer", choice: { offer: "retainer", interval: "month" } as Offer },
          { key: "yearly", show: offers.yearly, price: `${formatUsd(INVESTIGATOR_PRICING.yearly)}/yr`, note: "Retainer billed yearly (2 months free)", cta: "Start yearly retainer", choice: { offer: "retainer", interval: "year" } as Offer },
          { key: "incident", show: offers.incident, price: formatUsd(INVESTIGATOR_PRICING.incidentPass), note: `Incident pass · one case · ${INVESTIGATOR_PRICING.incidentPassDays} days of access`, cta: "Buy incident pass", choice: { offer: "incident" } as Offer },
        ].map((o) => (
          <div key={o.key} className="flex flex-col rounded-lg border border-border bg-card p-4">
            <div className="font-display text-lg text-foreground">{o.price}</div>
            <p className="mb-3 flex-1 font-mono text-[10px] text-muted-foreground">{o.note}</p>
            {selfServe && o.show && (
              <button
                type="button"
                onClick={() => subscribe(o.choice)}
                disabled={starting}
                className="inline-flex min-h-10 items-center justify-center rounded-lg bg-primary px-3 text-[11px] font-bold uppercase tracking-wider text-primary-foreground disabled:opacity-60"
              >
                {starting ? "Opening checkout…" : o.cta}
              </button>
            )}
          </div>
        ))}
      </div>
      <a
        href={href}
        target={community ? "_blank" : undefined}
        rel={community ? "noopener noreferrer" : undefined}
        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-5 py-2.5 text-[13px] font-bold uppercase tracking-wider text-primary-foreground"
      >
        {community ? "Open ChainRivals Cloud" : "Talk to us about Investigator"}
      </a>
      {checkoutError && <p className="mt-2 font-mono text-[11px] text-red-400">{checkoutError}</p>}
      <p className="mt-3 font-mono text-[10px] text-muted-foreground">
        Active incident? Contact us immediately — freeze windows close fast.
      </p>
    </div>
  );
}
