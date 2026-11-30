"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { ChevronRight, Wallet } from "lucide-react";
import { UserMenu } from "@/components/auth/UserMenu";
import { cn } from "@/lib/utils";

function shortAddress(address: string) {
  if (address.length < 12) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function SidebarAccountPanel() {
  return (
    <div
      className={cn(
        "rounded-xl border border-primary/20 bg-gradient-to-b from-primary/[0.10] via-card to-card p-px",
        "shadow-[0_12px_40px_-16px_hsl(var(--primary)/0.35)]",
      )}
    >
      <div className="overflow-hidden rounded-[11px] border border-border/50 bg-card/90 px-2.5 pb-2 pt-2 backdrop-blur-md sm:px-3 sm:pb-2.5 sm:pt-2">
        <p className="mb-1 font-mono text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
          Session
        </p>
        <UserMenu variant="drawer" embedded />

        <div
          className="my-2 h-px w-full bg-gradient-to-r from-transparent via-border to-transparent"
          aria-hidden
        />

        <ConnectButton.Custom>
          {({ mounted, account, chain, openConnectModal, openAccountModal, openChainModal }) => {
            if (!mounted) {
              return <div className="h-14 animate-pulse rounded-lg bg-muted/40" aria-hidden />;
            }

            if (!account) {
              return (
                <button
                  type="button"
                  onClick={openConnectModal}
                  className={cn(
                    "group flex w-full items-center gap-2 rounded-lg border border-dashed border-primary/35 bg-primary/[0.06] px-2.5 py-2 text-left transition-all",
                    "hover:border-primary/55 hover:bg-primary/[0.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  )}
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary ring-1 ring-primary/25 transition-colors group-hover:bg-primary/20">
                    <Wallet className="h-4 w-4" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className="block text-[11px] font-semibold text-foreground"
                      style={{ fontFamily: "var(--font-mono)" }}
                    >
                      Connect wallet
                    </span>
                    <span className="mt-0.5 block line-clamp-1 text-[9px] leading-tight text-muted-foreground">
                      Scans, Security Lab, and on-chain context.
                    </span>
                  </span>
                  <ChevronRight
                    className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                    aria-hidden
                  />
                </button>
              );
            }

            const unsupported = chain?.unsupported;

            return (
              <div className="space-y-2">
                {unsupported && (
                  <div
                    className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[10px] font-medium leading-snug text-amber-200"
                    style={{ fontFamily: "var(--font-mono)" }}
                    role="status"
                  >
                    Unsupported network — switch chain to continue.
                  </div>
                )}

                <div
                  className={cn(
                    "flex gap-2 rounded-lg border border-border/60 bg-gradient-to-br from-muted/40 to-transparent p-2",
                    unsupported && "border-amber-500/30",
                  )}
                >
                  {account.ensAvatar ? (
                    <img
                      src={account.ensAvatar}
                      alt=""
                      className="h-10 w-10 shrink-0 rounded-lg object-cover ring-1 ring-primary/35 ring-offset-1 ring-offset-card"
                    />
                  ) : (
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-primary/35 via-primary/15 to-transparent ring-1 ring-primary/25 ring-offset-1 ring-offset-card">
                      <Wallet className="h-4 w-4 text-primary" aria-hidden />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <p
                        className="truncate text-[11px] font-semibold text-foreground"
                        style={{ fontFamily: "var(--font-mono)" }}
                        title={account.displayName}
                      >
                        {account.displayName}
                      </p>
                      {account.hasPendingTransactions && (
                        <span className="relative flex h-2 w-2 shrink-0" aria-label="Pending transactions">
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary/60 opacity-75" />
                          <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
                        </span>
                      )}
                    </div>
                    {account.displayBalance ? (
                      <p
                        className="mt-0.5 text-[10px] font-semibold tabular-nums text-primary"
                        style={{ fontFamily: "var(--font-mono)" }}
                      >
                        {account.displayBalance}
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <button
                    type="button"
                    onClick={openChainModal}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/60 px-2 py-2 text-left transition-colors",
                      "hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {chain?.hasIcon && chain.iconUrl ? (
                        <span
                          className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted/50 ring-1 ring-border/60"
                          style={chain.iconBackground ? { background: chain.iconBackground } : undefined}
                        >
                          <img src={chain.iconUrl} alt="" className="h-5 w-5" />
                        </span>
                      ) : (
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-muted/50 ring-1 ring-border/60">
                          <Wallet className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                        </span>
                      )}
                      <span className="min-w-0">
                        <span
                          className="block text-[9px] font-semibold uppercase tracking-wider text-muted-foreground"
                          style={{ fontFamily: "var(--font-mono)" }}
                        >
                          Network
                        </span>
                        <span
                          className="block truncate text-[11px] font-semibold text-foreground"
                          style={{ fontFamily: "var(--font-mono)" }}
                        >
                          {chain?.name ?? "Unknown"}
                        </span>
                      </span>
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  </button>

                  <button
                    type="button"
                    onClick={openAccountModal}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-lg border border-primary/25 bg-primary/[0.08] px-2 py-2 text-left transition-colors",
                      "hover:bg-primary/[0.14] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    )}
                  >
                    <span className="min-w-0">
                      <span
                        className="block text-[9px] font-semibold uppercase tracking-wider text-primary/90"
                        style={{ fontFamily: "var(--font-mono)" }}
                      >
                        Wallet
                      </span>
                      <span
                        className="block truncate text-[11px] font-semibold text-foreground"
                        style={{ fontFamily: "var(--font-mono)" }}
                        title={account.address}
                      >
                        {shortAddress(account.address)}
                      </span>
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-primary/80" aria-hidden />
                  </button>
                </div>
              </div>
            );
          }}
        </ConnectButton.Custom>
      </div>
    </div>
  );
}
