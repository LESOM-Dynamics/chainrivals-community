"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  PRODUCT_MODULES,
  getModuleForPath,
  type ProductModuleId,
} from "@/lib/constants";
import { cn } from "@/lib/utils";
import { isCloudEdition } from "@/lib/edition";

const STORAGE_KEY = "cr_active_module";

function readStoredModule(): ProductModuleId {
  if (typeof window === "undefined") return "watchtower";
  const raw = window.localStorage.getItem(STORAGE_KEY);
  return raw === "investigator" ? "investigator" : "watchtower";
}

export function useActiveModule(): ProductModuleId {
  const pathname = usePathname();
  const fromPath = getModuleForPath(pathname);
  const [stored, setStored] = useState<ProductModuleId>("watchtower");

  useEffect(() => {
    setStored(readStoredModule());
  }, []);

  useEffect(() => {
    if (fromPath) {
      window.localStorage.setItem(STORAGE_KEY, fromPath);
      setStored(fromPath);
    }
  }, [fromPath]);

  return fromPath ?? stored;
}

export function ModuleSwitcher({
  collapsed,
  onNavigate,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const active = useActiveModule();
  const cloud = isCloudEdition();

  return (
    <div
      className={cn(
        "rounded-lg border border-sidebar-border bg-sidebar-accent/40 p-1",
        collapsed && "p-0.5",
      )}
      role="group"
      aria-label="Product module"
    >
      <div className={cn("grid gap-1", collapsed ? "grid-cols-1" : "grid-cols-2")}>
        {PRODUCT_MODULES.map((mod) => {
          const isActive = active === mod.id;
          const cloudOnly = mod.availability === "cloud" && !cloud;
          return (
            <Link
              key={mod.id}
              href={mod.defaultPath}
              onClick={onNavigate}
              title={cloudOnly ? `${mod.description} — ChainRivals Cloud` : mod.description}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "rounded-md px-2 py-2 text-center font-mono text-[10px] font-semibold uppercase tracking-[0.12em] transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
                isActive
                  ? "bg-primary/15 text-primary ring-1 ring-primary/25"
                  : "text-sidebar-foreground/65 hover:bg-sidebar-accent hover:text-sidebar-foreground",
                collapsed && "px-1.5 py-2.5 text-[9px]",
              )}
              data-tour={`module-${mod.id}`}
            >
              {collapsed ? (mod.id === "watchtower" ? "WT" : "INV") : mod.label}
              {cloudOnly && !collapsed && (
                <span className="ml-1 rounded-sm bg-primary/15 px-1 py-px text-[8px] tracking-normal text-primary">CLOUD</span>
              )}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
