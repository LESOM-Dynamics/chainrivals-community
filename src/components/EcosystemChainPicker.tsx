"use client";

import { ADAPTERS, getAdapter } from "@/adapters/registry";
import type { EcosystemId } from "@/adapters/types";
import { cn } from "@/lib/utils";

interface Props {
  ecosystem: EcosystemId;
  chainId: string;
  onChange: (ecosystem: EcosystemId, chainId: string) => void;
  size?: "sm" | "md";
}

/**
 * Two-row picker: ecosystem chips on top, that ecosystem's chains below.
 */
export function EcosystemChainPicker({ ecosystem, chainId, onChange, size = "md" }: Props) {
  const active = getAdapter(ecosystem);
  const chipPad = size === "sm" ? "px-2.5 py-1.5 text-[10px]" : "px-3 py-2 text-[11px]";

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="chip-scroll flex-wrap sm:overflow-visible">
        {ADAPTERS.map((a) => {
          const on = a.ecosystem.id === ecosystem;
          return (
            <button
              key={a.ecosystem.id}
              type="button"
              onClick={() => onChange(a.ecosystem.id, a.chains[0].id)}
              title={a.ecosystem.description}
              className={cn(
                "inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md border font-mono font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                chipPad,
              )}
              style={{
                borderColor: on ? a.ecosystem.color : "hsl(var(--border))",
                background: on ? `${a.ecosystem.color}22` : "hsl(var(--background))",
                color: on ? a.ecosystem.color : "hsl(var(--muted-foreground))",
              }}
            >
              <span aria-hidden>{a.ecosystem.icon}</span>
              {a.ecosystem.label}
            </button>
          );
        })}
      </div>
      <div className="chip-scroll flex-wrap sm:overflow-visible">
        {active.chains.map((c) => {
          const on = c.id === chainId;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => onChange(ecosystem, c.id)}
              title={c.name}
              className={cn(
                "inline-flex min-h-9 shrink-0 items-center rounded-md border font-mono font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                chipPad,
                on
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="max-w-[9rem] truncate sm:max-w-none">{c.short}</span>
              {c.isTestnet ? <span className="ml-1 opacity-70">·t</span> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
