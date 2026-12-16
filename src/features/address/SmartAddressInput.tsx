import { useEffect } from "react";
import { Search } from "lucide-react";
import { CHAINS_BY_ID } from "@/lib/constants";
import { Spinner } from "@/components/shared-ui";
import { useAddressDetection } from "./useAddressDetection";
import type { AddressDetectionResult } from "./detectAddress";
import { colors } from "@/design-system/tokens";
import { cn } from "@/lib/utils";

interface SmartAddressInputProps {
  value: string;
  onChange: (value: string) => void;
  onScan: () => void;
  disabled?: boolean;
  defaultRpcUrl?: string;
  placeholder?: string;
  onSuggestedChainId?: (chainId: string) => void;
  currentChainId?: string;
}

/**
 * Picks a chain to auto-select from the detected ones: none if they span several
 * ecosystems (ambiguous format), the current chain if it is among them, otherwise
 * the first mainnet.
 */
export function suggestChainId(detected: string[] | undefined, currentChainId?: string): string | null {
  if (!detected?.length) return null;
  const ecosystems = new Set(detected.map((id) => CHAINS_BY_ID[id]?.ecosystem));
  if (ecosystems.size !== 1) return null;
  if (currentChainId && detected.includes(currentChainId)) return null;
  return detected.find((id) => !CHAINS_BY_ID[id]?.isTestnet) ?? detected[0];
}

export function SmartAddressInput({
  value,
  onChange,
  onScan,
  disabled = false,
  defaultRpcUrl,
  placeholder = "Enter wallet or contract address (0x…)",
  onSuggestedChainId,
  currentChainId,
}: SmartAddressInputProps) {
  const { meta, isDetecting } = useAddressDetection(value, defaultRpcUrl);

  useEffect(() => {
    const suggestion = suggestChainId(meta?.detectedChainIds, currentChainId);
    if (suggestion && onSuggestedChainId) onSuggestedChainId(suggestion);
  }, [meta?.detectedChainIds, onSuggestedChainId]);

  return (
    <div className="grid w-full min-w-0 grid-cols-1 gap-2.5">
      <div className="flex w-full min-w-0 flex-col gap-2 sm:flex-row sm:gap-0">
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && onScan()}
          placeholder={placeholder}
          disabled={disabled}
          aria-label="Wallet or contract address"
          aria-describedby={meta ? "address-feedback" : undefined}
          aria-invalid={meta ? !meta.isValid : undefined}
          className="min-h-12 min-w-0 flex-1 rounded-lg border border-border bg-card px-4 py-3.5 font-mono text-[13px] text-foreground outline-none placeholder:text-muted-foreground focus:border-primary focus:caret-primary disabled:opacity-60 sm:rounded-l-lg sm:rounded-r-none sm:border-r-0 sm:px-5"
        />
        <button
          type="button"
          onClick={onScan}
          disabled={disabled || !meta?.isValid}
          aria-label={disabled ? undefined : "Check now"}
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg border-0 px-6 py-3.5 text-[13px] font-bold uppercase tracking-wider text-primary-foreground outline-none transition-opacity hover:opacity-95 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-55 sm:rounded-l-none sm:rounded-r-lg sm:px-7"
          style={{ background: colors.gradient }}
        >
          {disabled ? (
            <>
              <Spinner size={16} color="currentColor" />
              Working…
            </>
          ) : (
            <>
              <Search className="size-4" aria-hidden />
              Check Now
            </>
          )}
        </button>
      </div>

      {meta && <AddressFeedback meta={meta} isDetecting={isDetecting} />}
    </div>
  );
}

function AddressFeedback({
  meta,
  isDetecting,
}: {
  meta: AddressDetectionResult;
  isDetecting: boolean;
}) {
  return (
    <div
      id="address-feedback"
      role="status"
      aria-live="polite"
      className={cn(
        "rounded-lg border p-2.5 text-left",
        meta.isValid ? "border-safe/25 bg-safe/[0.04]" : "border-destructive/30 bg-destructive/10",
      )}
    >
      <div className="flex items-center gap-2">
        <span className={cn("text-[11px]", meta.isValid ? "text-safe" : "text-red-300")}>
          {meta.feedback}
        </span>
        {isDetecting && <Spinner size={12} color={meta.isValid ? colors.safeHex : "#fca5a5"} />}
      </div>
      {meta.isValid && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <TypeBadge type={meta.type} />
          {meta.detectedChainIds.length > 0 &&
            meta.detectedChainIds.slice(0, 8).map((chainId) => (
              <ChainBadge key={chainId} chainId={chainId} />
            ))}
        </div>
      )}
    </div>
  );
}

function TypeBadge({ type }: { type: "wallet" | "contract" | "unknown" }) {
  const label = type === "unknown" ? "Unknown" : type === "wallet" ? "Wallet" : "Contract";
  return (
    <span
      className={cn(
        "rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase",
        type === "contract" && "bg-primary/15 text-primary",
        type === "wallet" && "bg-safe/10 text-safe",
        type === "unknown" && "bg-muted text-muted-foreground",
      )}
    >
      {label}
    </span>
  );
}

function ChainBadge({ chainId }: { chainId: string }) {
  const chain = CHAINS_BY_ID[chainId];
  const name = chain?.short ?? chain?.name ?? chainId;
  const color = chain?.color ?? colors.muted;

  return (
    <span
      className="rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium"
      style={{ background: `${color}20`, color, borderColor: `${color}40` }}
    >
      {name}
    </span>
  );
}
