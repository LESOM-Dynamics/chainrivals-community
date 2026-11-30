"use client";

import Link from "next/link";
import { Plug } from "lucide-react";
import { PrimaryBtn, SecondaryBtn } from "@/components/shared-ui";
import { cn } from "@/lib/utils";

export function connectMarketplaceHref(opts: {
  providerId?: string;
  module?: string;
  returnTo?: string;
  intent?: "grant" | "connect";
}) {
  const base = opts.providerId ? `/connectors/${opts.providerId}` : "/connectors";
  const params = new URLSearchParams();
  if (opts.intent) params.set("intent", opts.intent);
  if (opts.module) params.set("module", opts.module);
  if (opts.returnTo) params.set("returnTo", opts.returnTo);
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

export function ConnectToEnable(props: {
  title: string;
  description: string;
  providerId?: string;
  providerIds?: string[];
  module?: string;
  returnTo?: string;
  className?: string;
}) {
  const primaryId = props.providerId || props.providerIds?.[0];
  const href = connectMarketplaceHref({
    providerId: primaryId,
    module: props.module,
    returnTo: props.returnTo || (typeof window !== "undefined" ? window.location.pathname : undefined),
    intent: "connect",
  });

  return (
    <div className={cn("rounded-lg border border-border bg-card p-5", props.className)}>
      <div className="mb-2 flex items-center gap-2 font-display text-sm font-bold text-foreground">
        <Plug className="size-4 text-primary" aria-hidden />
        {props.title}
      </div>
      <p className="mb-4 font-mono text-[11px] leading-relaxed text-muted-foreground">{props.description}</p>
      <div className="flex flex-wrap gap-2">
        <Link href={href}>
          <PrimaryBtn>Connect in Marketplace</PrimaryBtn>
        </Link>
        <Link href="/connectors">
          <SecondaryBtn>Browse connectors</SecondaryBtn>
        </Link>
      </div>
    </div>
  );
}
