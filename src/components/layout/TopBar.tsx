"use client";

import { Search } from "lucide-react";
import { usePathname } from "next/navigation";
import { UserMenu } from "@/components/auth/UserMenu";
import { WalletButton } from "@/components/WalletButton";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { getActiveNavItem, getModuleForPath, PRODUCT_MODULES } from "@/lib/constants";
import { cn } from "@/lib/utils";

interface TopBarProps {
  onOpenCommand: () => void;
}

export function TopBar({ onOpenCommand }: TopBarProps) {
  const pathname = usePathname();
  const active = getActiveNavItem(pathname);
  const moduleId = getModuleForPath(pathname);
  const moduleLabel = PRODUCT_MODULES.find((m) => m.id === moduleId)?.label;

  return (
    <header
      className={cn(
        "sticky top-0 z-40 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background/85 px-3 backdrop-blur-xl sm:gap-3 sm:px-4",
      )}
      role="banner"
    >
      <SidebarTrigger
        className="touch-target size-11 shrink-0 md:size-8"
        data-tour="tour-menu"
      />

      <div className="min-w-0 flex-1">
        <p className="truncate font-display text-sm font-semibold tracking-tight text-foreground sm:text-[15px]">
          {active?.label ?? "ChainRivals"}
        </p>
        <p className="hidden truncate text-[11px] text-muted-foreground sm:block">
          {moduleLabel
            ? `${moduleLabel} module`
            : active?.scope === "platform"
              ? "Platform"
              : "Web3 security intelligence"}
        </p>
      </div>

      <button
        type="button"
        onClick={onOpenCommand}
        data-tour="tour-command"
        className={cn(
          "inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-foreground/[0.03] px-3 text-sm text-muted-foreground transition-colors",
          "hover:bg-foreground/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          "md:min-h-9 md:min-w-[12rem]",
        )}
        aria-label="Open command palette"
      >
        <Search className="size-4 shrink-0" aria-hidden />
        <span className="hidden sm:inline">Search</span>
        <kbd className="ml-auto hidden rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground md:inline-block">
          ⌘K
        </kbd>
      </button>

      <div
        className="flex shrink-0 items-center gap-1.5 sm:gap-3"
        data-tour="tour-account"
      >
        <UserMenu />
        <WalletButton />
      </div>
    </header>
  );
}
