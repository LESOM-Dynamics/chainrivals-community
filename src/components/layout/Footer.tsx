"use client";

import Link from "next/link";
import { PrimaryBtn } from "@/components/shared-ui";
import { Logo } from "@/components/Logo";

interface FooterProps {
  onHelp?: () => void;
}

export function Footer({ onHelp }: FooterProps) {
  return (
    <footer className="border-t border-border bg-background px-[var(--page-gutter)] py-8" role="contentinfo">
      <div className="mx-auto flex max-w-content flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <Logo size={28} showWordmark className="mb-3" />
          <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
            Multi-provider AI audits, wallet support, and exploit intelligence for Web3 security teams.
          </p>
          <p className="mt-3 text-xs text-muted-foreground">
            <Link href="/briefs" className="font-medium text-primary hover:underline">
              ChainRivals Signal
            </Link>
            {" — "}security briefings and threat intelligence.
          </p>
        </div>
        <div className="flex shrink-0 flex-col gap-2 sm:items-end">
          <PrimaryBtn onClick={() => onHelp?.()} style={{ padding: "10px 16px" }}>
            Platform Guide
          </PrimaryBtn>
          <Link href="/briefs#subscribe" className="text-xs font-semibold text-muted-foreground hover:text-foreground">
            Subscribe to Signal
          </Link>
        </div>
      </div>
    </footer>
  );
}
