"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Logo } from "@/components/Logo";
import { cn } from "@/lib/utils";

const CATEGORY_LINKS = [
  { slug: "security-briefings", label: "Briefings" },
  { slug: "threat-intelligence", label: "Threat Intel" },
  { slug: "exploit-breakdown", label: "Exploits" },
  { slug: "security-guides", label: "Guides" },
];

export function EditorialChrome({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  return (
    <div className="flex min-h-dvh w-full min-w-0 flex-col bg-background text-foreground">
      <header className="sticky top-0 z-40 border-b border-border/80 bg-background/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-content items-center justify-between gap-4 px-[var(--page-gutter)] py-3">
          <div className="flex min-w-0 items-center gap-6">
            <Link href="/briefs" className="flex items-center gap-2" aria-label="ChainRivals Signal">
              <Logo size={28} showWordmark />
              <span className="hidden border-l border-border pl-2 text-xs font-semibold uppercase tracking-[0.14em] text-primary sm:inline">
                Signal
              </span>
            </Link>
            <nav className="hidden items-center gap-1 md:flex" aria-label="Signal categories">
              {CATEGORY_LINKS.map((c) => {
                const href = `/briefs/category/${c.slug}`;
                const active = pathname === href;
                return (
                  <Link
                    key={c.slug}
                    href={href}
                    className={cn(
                      "rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground",
                      active && "bg-primary/10 text-primary",
                    )}
                  >
                    {c.label}
                  </Link>
                );
              })}
            </nav>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Link
              href="/briefs#subscribe"
              className="rounded-md px-3 py-2 text-xs font-semibold text-primary hover:bg-primary/10"
            >
              Subscribe
            </Link>
            <Link
              href="/"
              className="rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-xs font-semibold text-foreground hover:bg-foreground/[0.06]"
            >
              Open platform
            </Link>
          </div>
        </div>
      </header>

      <main role="main" className="min-w-0 flex-1">
        {children}
      </main>

      <footer className="border-t border-border px-[var(--page-gutter)] py-8">
        <div className="mx-auto flex max-w-content flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold text-foreground">ChainRivals Signal</p>
            <p className="mt-1 max-w-md text-sm text-muted-foreground">
              Web3 security intelligence — understand threats, learn from incidents, take action.
            </p>
          </div>
          <div className="flex flex-wrap gap-3 text-xs font-medium text-muted-foreground">
            <Link href="/briefs/feed.xml" className="hover:text-foreground">
              RSS
            </Link>
            <Link href="/briefs/studio" className="hover:text-foreground">
              Studio
            </Link>
            <Link href="/monitor" className="hover:text-foreground">
              WatchTower
            </Link>
            <Link href="/investigator" className="hover:text-foreground">
              Investigator
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
