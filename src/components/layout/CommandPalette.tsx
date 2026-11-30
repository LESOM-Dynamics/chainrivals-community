"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CircleHelp, Compass } from "lucide-react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { NavIcon } from "@/components/NavIcon";
import { NAV_GROUPS, getNavItemById } from "@/lib/constants";

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onHelp?: () => void;
  onStartTour?: () => void;
}

export function CommandPalette({ open, onOpenChange, onHelp, onStartTour }: CommandPaletteProps) {
  const router = useRouter();

  const go = useCallback(
    (path: string) => {
      onOpenChange(false);
      router.push(path);
    },
    [onOpenChange, router],
  );

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput placeholder="Jump to a module…" />
      <CommandList className="max-h-[min(60dvh,360px)]">
        <CommandEmpty>No matching modules.</CommandEmpty>
        {NAV_GROUPS.map((group) => (
          <CommandGroup key={group.id} heading={group.label}>
            {group.itemIds.map((id) => {
              const item = getNavItemById(id);
              if (!item) return null;
              return (
                <CommandItem
                  key={item.id}
                  value={`${item.label} ${group.label} ${item.path}`}
                  onSelect={() => go(item.path)}
                  className="min-h-11 cursor-pointer gap-2"
                >
                  <NavIcon iconId={item.iconId} size={16} className="shrink-0 text-muted-foreground" />
                  <span>{item.label}</span>
                  {item.id === "connectors" && (
                    <span className="ml-auto text-[10px] uppercase tracking-wider text-muted-foreground">
                      Marketplace
                    </span>
                  )}
                </CommandItem>
              );
            })}
          </CommandGroup>
        ))}
        {(onHelp || onStartTour) && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Help">
              {onHelp && (
                <CommandItem
                  value="Platform Guide Help"
                  onSelect={() => {
                    onOpenChange(false);
                    onHelp();
                  }}
                  className="min-h-11 cursor-pointer gap-2"
                >
                  <CircleHelp className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span>Platform Guide</span>
                </CommandItem>
              )}
              {onStartTour && (
                <CommandItem
                  value="Take a tour Tour Guide walkthrough"
                  onSelect={() => onStartTour()}
                  className="min-h-11 cursor-pointer gap-2"
                >
                  <Compass className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span>Take a tour</span>
                </CommandItem>
              )}
            </CommandGroup>
          </>
        )}
      </CommandList>
    </CommandDialog>
  );
}

/** Global Cmd/Ctrl+K listener for the command palette */
export function useCommandPaletteShortcut(setOpen: (open: boolean) => void) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setOpen]);
}

export function useCommandPalette() {
  const [open, setOpen] = useState(false);
  useCommandPaletteShortcut(setOpen);
  return { open, setOpen };
}
