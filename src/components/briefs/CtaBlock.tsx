"use client";

import Link from "next/link";

export function CtaBlock({
  slug,
  label,
  href,
}: {
  slug: string;
  label: string;
  href: string;
}) {
  async function onClick() {
    try {
      void fetch("/api/briefs/hit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, kind: "cta" }),
        keepalive: true,
      });
    } catch {
      /* ignore */
    }
  }

  return (
    <aside className="my-10 border border-primary/25 bg-primary/[0.06] px-5 py-5">
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">Take action</p>
      <p className="mt-2 text-sm text-muted-foreground">
        Use ChainRivals to move from reading to investigation.
      </p>
      <Link
        href={href}
        onClick={onClick}
        className="mt-4 inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-bold uppercase tracking-wider text-primary-foreground"
        style={{ background: "hsl(var(--primary))" }}
      >
        {label}
      </Link>
    </aside>
  );
}
