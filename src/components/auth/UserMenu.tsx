import { LogOut, Crown, Sparkles, ShieldCheck, Bot } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/contexts/AuthContext";
import { useUsage } from "@/hooks/use-usage";
import { useToast } from "@/contexts/ToastContext";
import { openBilling } from "@/lib/billing";
import { colors } from "@/design-system/tokens";
import { cn } from "@/lib/utils";
import { isCloudEdition } from "@/lib/edition";

const C = { ...colors };

export interface UserMenuProps {
  variant?: "default" | "drawer";
  /** When true with `variant="drawer"`, omit inner card chrome when nested inside the sidebar account panel. */
  embedded?: boolean;
}

export function UserMenu({ variant = "default", embedded = false }: UserMenuProps) {
  const { user, isAnonymous, signOut, openAuthDialog } = useAuth();
  const { isPro, planName, tier, billingEnabled, scanCount, scanLimit, aiCount, aiLimit, platformAdmin } = useUsage();
  const toast = useToast();
  // Free and Pro accounts can move up; Protocol/Enterprise changes go through billing or sales.
  const showUpgrade = billingEnabled && (tier === "free" || tier === "pro");
  const upgradeLabel = tier === "pro" ? "Upgrade to Protocol" : "See plans";
  const showAdmin = platformAdmin && isCloudEdition();
  const showAgents = isCloudEdition();
  const goTo = (path: string) => window.location.assign(path);
  const billing = async (kind: "checkout" | "portal") => {
    const error = await openBilling(kind);
    if (error) toast(error, "error");
  };

  if (isAnonymous) {
    if (variant === "drawer") {
      if (embedded) {
        return (
          <div className="flex flex-col gap-1.5">
            <p className="sr-only">
              Sync usage limits, saved history, and Pro features across devices.
            </p>
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-primary/25 to-primary/5 ring-1 ring-primary/20">
                <Sparkles className="h-4 w-4 text-primary" aria-hidden />
              </span>
              <p
                className="min-w-0 flex-1 text-[11px] font-semibold leading-tight text-foreground"
                style={{ fontFamily: "var(--font-mono)" }}
              >
                Sign in for full access
              </p>
              <button
                type="button"
                onClick={() => openAuthDialog("signin")}
                className="shrink-0 rounded-lg border border-primary/35 bg-primary/[0.12] px-2.5 py-1 text-[10px] font-semibold text-foreground transition-colors hover:bg-primary/[0.18] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                style={{ fontFamily: "var(--font-mono)" }}
              >
                Sign in
              </button>
            </div>
            <p
              className="rounded-md bg-background/50 px-2 py-1 text-[9px] text-muted-foreground ring-1 ring-border/40"
              style={{ fontFamily: "var(--font-mono)" }}
            >
              Guest · {scanCount}/{scanLimit} scans · {aiCount}/{aiLimit} AI
            </p>
          </div>
        );
      }

      return (
        <div
          className={cn(
            "flex flex-col gap-3",
            "rounded-xl border border-border/60 bg-muted/15 p-3",
          )}
        >
          <div className="flex gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary/25 to-primary/5 ring-1 ring-primary/20">
              <Sparkles className="h-5 w-5 text-primary" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p
                className="text-xs font-semibold text-foreground"
                style={{ fontFamily: "var(--font-mono)" }}
              >
                Sign in for full access
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                Sync usage limits, saved history, and Pro features across devices.
              </p>
            </div>
          </div>
          <p
            className="rounded-lg bg-background/50 px-2.5 py-2 text-[10px] text-muted-foreground ring-1 ring-border/40"
            style={{ fontFamily: "var(--font-mono)" }}
          >
            Guest · {scanCount}/{scanLimit} scans · {aiCount}/{aiLimit} AI
          </p>
          <button
            type="button"
            onClick={() => openAuthDialog("signin")}
            className="w-full rounded-xl border border-primary/30 bg-primary/[0.12] py-2.5 text-xs font-semibold text-foreground transition-colors hover:bg-primary/[0.18] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            style={{ fontFamily: "var(--font-mono)" }}
          >
            Sign in
          </button>
        </div>
      );
    }

    return (
      <div className="flex items-center gap-2">
        <span style={{ fontSize: 11, color: C.muted, fontFamily: "var(--font-mono)" }} className="hidden sm:inline">
          {scanCount}/{scanLimit} scans · {aiCount}/{aiLimit} AI
        </span>
        <button
          type="button"
          onClick={() => openAuthDialog("signin")}
          className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          style={{ fontFamily: "var(--font-mono)" }}
        >
          Sign in
        </button>
      </div>
    );
  }

  const walletAddress = user?.user_metadata?.wallet_address as string | undefined;
  const walletEcosystem = (user?.user_metadata?.wallet_ecosystem as string | undefined) ?? "wallet";
  const email = walletAddress
    ? `${walletEcosystem.toUpperCase()} · ${walletAddress.slice(0, 6)}…${walletAddress.slice(-4)}`
    : user?.email ?? "";
  const initial = (walletAddress ? walletEcosystem : email).slice(0, 1).toUpperCase();

  if (variant === "drawer") {
    const drawerGap = embedded ? "gap-2" : "gap-3";
    const avatarClass = embedded
      ? "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sm font-semibold text-foreground bg-gradient-to-br from-primary/30 to-primary/5 ring-1 ring-primary/25"
      : cn(
          "flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-base font-semibold text-foreground",
          "bg-gradient-to-br from-primary/30 to-primary/5 ring-2 ring-primary/25",
          "ring-offset-2 ring-offset-card",
        );

    return (
      <div
        className={cn(
          "flex flex-col",
          drawerGap,
          !embedded && "rounded-xl border border-border/60 bg-muted/15 p-3",
        )}
      >
        <div className={cn("flex", embedded ? "gap-2" : "gap-3")}>
          <div className={avatarClass} style={{ fontFamily: "var(--font-display)" }} aria-hidden>
            {initial}
          </div>
          <div className="min-w-0 flex-1">
            <p
              className={cn(
                "truncate font-semibold text-foreground",
                embedded ? "text-[11px] leading-tight" : "text-sm",
              )}
              style={{ fontFamily: "var(--font-mono)" }}
              title={email}
            >
              {email}
            </p>
            <p
              className={cn("text-muted-foreground", embedded ? "mt-0.5 text-[10px]" : "mt-1 text-[11px]")}
              style={{ fontFamily: "var(--font-mono)" }}
            >
              {scanCount}/{scanLimit} scans · {aiCount}/{aiLimit} AI
              {isPro ? <span className="ml-1.5 font-semibold text-primary">{planName}</span> : null}
            </p>
          </div>
        </div>
        <div className={cn("flex flex-col", embedded ? "gap-1.5" : "gap-2")}>
          {showUpgrade && (
            <button
              type="button"
              onClick={() => goTo("/pricing")}
              className={cn(
                "flex w-full items-center justify-center gap-2 border border-primary/35 bg-primary/[0.1] text-xs font-semibold text-primary transition-colors hover:bg-primary/[0.16] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                embedded ? "rounded-lg py-1.5" : "rounded-xl py-2.5",
              )}
              style={{ fontFamily: "var(--font-mono)" }}
            >
              <Crown className="h-3.5 w-3.5 shrink-0" aria-hidden />
              {upgradeLabel}
            </button>
          )}
          {showAgents && (
            <button
              type="button"
              onClick={() => goTo("/agents")}
              className={cn(
                "flex w-full items-center justify-center gap-2 border border-border bg-background/60 text-xs font-semibold text-foreground transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                embedded ? "rounded-lg py-1.5" : "rounded-xl py-2.5",
              )}
              style={{ fontFamily: "var(--font-mono)" }}
            >
              <Bot className="h-3.5 w-3.5 shrink-0" aria-hidden />
              Agent API
            </button>
          )}
          {showAdmin && (
            <button
              type="button"
              onClick={() => goTo("/admin")}
              className={cn(
                "flex w-full items-center justify-center gap-2 border border-border bg-background/60 text-xs font-semibold text-foreground transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                embedded ? "rounded-lg py-1.5" : "rounded-xl py-2.5",
              )}
              style={{ fontFamily: "var(--font-mono)" }}
            >
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden />
              Admin console
            </button>
          )}
          <button
            type="button"
            onClick={() => signOut()}
            className={cn(
              "flex w-full items-center justify-center gap-2 border border-border bg-background/60 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              embedded ? "rounded-lg py-1.5" : "rounded-xl py-2.5",
            )}
            style={{ fontFamily: "var(--font-mono)" }}
          >
            <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden />
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Account menu"
          className="flex h-8 w-8 items-center justify-center rounded-full border border-border bg-card text-sm font-semibold text-foreground transition-colors hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {initial}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[200px]">
        <div className="px-2 py-1.5">
          <p className="text-xs font-medium text-foreground truncate" style={{ fontFamily: "var(--font-mono)" }}>{email}</p>
          <p className="text-[10px] text-muted-foreground mt-0.5" style={{ fontFamily: "var(--font-mono)" }}>
            {scanCount}/{scanLimit} scans · {aiCount}/{aiLimit} AI
            {isPro && <span className="ml-1 text-primary">{planName}</span>}
          </p>
        </div>
        <DropdownMenuSeparator />
        {showUpgrade && (
          <DropdownMenuItem
            onClick={() => goTo("/pricing")}
            className="gap-2 text-primary font-semibold"
            style={{ fontFamily: "var(--font-mono)" }}
          >
            <Crown className="h-3.5 w-3.5" />
            {upgradeLabel}
          </DropdownMenuItem>
        )}
        {showAgents && (
          <DropdownMenuItem onClick={() => goTo("/agents")} className="gap-2" style={{ fontFamily: "var(--font-mono)" }}>
            <Bot className="h-3.5 w-3.5" />
            Agent API
          </DropdownMenuItem>
        )}
        {showAdmin && (
          <DropdownMenuItem onClick={() => goTo("/admin")} className="gap-2" style={{ fontFamily: "var(--font-mono)" }}>
            <ShieldCheck className="h-3.5 w-3.5" />
            Admin console
          </DropdownMenuItem>
        )}
        {isPro && billingEnabled && (
          <DropdownMenuItem onClick={() => billing("portal")} className="gap-2" style={{ fontFamily: "var(--font-mono)" }}>
            <Crown className="h-3.5 w-3.5" />
            Manage billing
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={() => signOut()} className="gap-2" style={{ fontFamily: "var(--font-mono)" }}>
          <LogOut className="h-3.5 w-3.5" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
