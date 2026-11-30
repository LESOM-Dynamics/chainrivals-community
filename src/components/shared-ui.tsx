import { useState, useId, type ReactNode, type CSSProperties, type ComponentPropsWithoutRef } from "react";
import { ChevronDown } from "lucide-react";
import { SEV_META, type SevMeta } from "@/lib/constants";
import { scoreCol } from "@/lib/helpers";
import { colors } from "@/design-system/tokens";
import { cn } from "@/lib/utils";

/* ─── Severity Badge ─── */
export function SevBadge({ sev, size = "sm" }: { sev: string; size?: "sm" | "lg" }) {
  const m: SevMeta = SEV_META[sev] || SEV_META.info;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border font-mono font-bold uppercase tracking-wider",
        size === "lg" ? "px-3.5 py-1 text-xs" : "px-2 py-0.5 text-[10px]",
      )}
      style={{ background: m.bg, borderColor: m.bd, color: m.tx }}
    >
      <span className="size-1.5 shrink-0 rounded-full" style={{ background: m.dot }} aria-hidden />
      {m.label}
    </span>
  );
}

/* ─── Score Arc ─── */
export function ScoreArc({ score, size = 100 }: { score: number; size?: number }) {
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - 10;
  const circ = 2 * Math.PI * r;
  const col = scoreCol(score);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="overflow-visible" aria-hidden>
      <circle cx={cx} cy={cy} r={r} fill="none" stroke="hsl(var(--foreground) / 0.06)" strokeWidth={8} />
      <circle
        cx={cx}
        cy={cy}
        r={r}
        fill="none"
        stroke={col}
        strokeWidth={8}
        strokeDasharray={`${(circ * score) / 100} ${circ}`}
        strokeDashoffset={circ * 0.25}
        strokeLinecap="round"
        className="transition-[stroke-dasharray] duration-1000 ease-out motion-reduce:transition-none"
      />
      <text
        x={cx}
        y={cy - 4}
        textAnchor="middle"
        fill="hsl(var(--foreground))"
        fontSize={size > 90 ? 22 : 15}
        fontWeight={800}
        fontFamily="var(--font-display)"
      >
        {score}
      </text>
      <text
        x={cx}
        y={cy + 12}
        textAnchor="middle"
        fill="hsl(var(--muted-foreground))"
        fontSize={size > 90 ? 11 : 9}
        fontFamily="var(--font-mono)"
      >
        /100
      </text>
    </svg>
  );
}

/* ─── Spinner ─── */
export function Spinner({ size = 16, color = colors.primaryHex }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className="animate-spin shrink-0" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke={color} strokeWidth="2.5" strokeDasharray="28 56" strokeLinecap="round" />
    </svg>
  );
}

/* ─── Tag ─── */
export function Tag({ children, color }: { children: ReactNode; color?: string }) {
  const c = color ?? "hsl(var(--muted-foreground))";
  return (
    <span
      className="inline-block rounded border px-2 py-0.5 font-mono text-[10px] font-semibold"
      style={{ background: `${c}18`, color: c, borderColor: `${c}35` }}
    >
      {children}
    </span>
  );
}

/* ─── Toast ─── */
export function Toast({ t }: { t: { msg: string; type: string } | null }) {
  if (!t) return null;
  const cfg: Record<string, string> = {
    error: "border-destructive/30 bg-destructive/10 text-red-300",
    success: "border-safe/25 bg-safe/10 text-safe",
    info: "border-primary/25 bg-primary/10 text-primary",
    warn: "border-amber-400/25 bg-amber-400/10 text-amber-200",
  };
  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={cn(
        "animate-text-reveal fixed bottom-20 right-4 z-[9999] max-w-[min(340px,calc(100vw-2rem))] rounded-lg border px-4 py-3 text-[13px] font-medium backdrop-blur-md sm:bottom-22 sm:right-6",
        cfg[t.type] || cfg.info,
      )}
    >
      {t.msg}
    </div>
  );
}

/* ─── Expand Card ─── */
export function ExpandCard({
  children,
  header,
  defaultOpen = false,
}: {
  children: ReactNode;
  header: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  const headerId = `expand-header-${id}`;
  const contentId = `expand-content-${id}`;
  return (
    <div className="mb-2 overflow-hidden rounded-lg border border-border">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={contentId}
        id={headerId}
        className="flex w-full min-h-11 cursor-pointer items-center gap-3 bg-foreground/[0.02] px-4 py-3 text-left transition-colors hover:bg-foreground/[0.04] focus-visible:outline-none sm:px-5 sm:py-4"
      >
        {header}
        <ChevronDown
          aria-hidden
          className={cn(
            "ml-auto size-3.5 shrink-0 text-muted-foreground transition-transform duration-200",
            open && "rotate-180",
          )}
        />
      </button>
      {open && (
        <div
          id={contentId}
          role="region"
          aria-labelledby={headerId}
          className="border-t border-border px-4 py-4 sm:px-5 sm:pb-5"
        >
          {children}
        </div>
      )}
    </div>
  );
}

/* ─── Issue Card ─── */
export function IssueCard({ issue }: { issue: any }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mb-2 overflow-hidden rounded-lg border border-border bg-foreground/[0.02]">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full min-h-11 cursor-pointer items-center gap-3 px-3 py-3 text-left transition-colors hover:bg-foreground/[0.03] focus-visible:outline-none sm:px-4"
      >
        <SevBadge sev={issue.severity} />
        <div className="min-w-0 flex-1">
          <div className="mb-0.5 font-display text-[13px] font-bold text-foreground">{issue.title}</div>
          {issue.location && (
            <div className="truncate font-mono text-[11px] text-muted-foreground">{issue.location}</div>
          )}
        </div>
        <span
          className={cn(
            "shrink-0 rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold",
            issue.patched
              ? "border-safe/20 bg-safe/10 text-safe"
              : "border-destructive/20 bg-destructive/10 text-red-400",
          )}
        >
          {issue.patched ? "FIXED" : "LIVE"}
        </span>
        <ChevronDown
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform duration-200",
            open && "rotate-180",
          )}
        />
      </button>
      {open && (
        <div className="border-t border-border px-3 pb-4 pt-0.5 sm:px-4">
          <p className="mb-3 pt-3 text-[13px] leading-relaxed text-muted-foreground">{issue.desc}</p>
          {issue.recommendation && (
            <div className="rounded-lg border border-safe/15 bg-safe/[0.04] px-3.5 py-2.5">
              <div className="mb-1.5 font-mono text-[10px] font-bold uppercase tracking-widest text-safe">
                Fix Recommendation
              </div>
              <div className="text-[13px] leading-relaxed text-muted-foreground">{issue.recommendation}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ─── Section Header ─── */
export function SectionHead({ title, sub, right }: { title: string; sub?: string; right?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4 sm:gap-5">
      <div className="min-w-0">
        <h2 className="text-title mb-1 text-foreground">{title}</h2>
        {sub && <p className="text-[13px] leading-relaxed text-muted-foreground">{sub}</p>}
      </div>
      {right && <div className="flex flex-wrap items-center gap-2 sm:gap-3">{right}</div>}
    </div>
  );
}

/* ─── Pill Button ─── */
export function Pill({
  active,
  onClick,
  children,
  color = colors.primaryHex,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  color?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="min-h-9 shrink-0 rounded-md border px-3 py-1.5 font-mono text-[11px] font-semibold transition-colors focus-visible:outline-none"
      style={{
        borderColor: active ? color : "hsl(var(--border))",
        background: active ? `${color}18` : "hsl(var(--foreground) / 0.03)",
        color: active ? color : "hsl(var(--muted-foreground))",
      }}
    >
      {children}
    </button>
  );
}

/* ─── Primary Button ─── */
export function PrimaryBtn({
  onClick,
  disabled,
  children,
  style = {},
  className,
  type = "button",
  ...rest
}: {
  onClick?: () => void;
  disabled?: boolean;
  children: ReactNode;
  style?: CSSProperties;
  className?: string;
  type?: "button" | "submit" | "reset";
} & Omit<ComponentPropsWithoutRef<"button">, "style" | "className" | "type" | "children" | "onClick" | "disabled">) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-5 py-2.5 text-[13px] font-bold uppercase tracking-wider transition-opacity focus-visible:outline-none disabled:cursor-not-allowed",
        "w-full sm:w-auto",
        className,
      )}
      style={{
        background: disabled ? "hsl(var(--foreground) / 0.04)" : colors.gradient,
        color: disabled ? "hsl(var(--muted-foreground))" : "hsl(var(--primary-foreground))",
        border: disabled ? "1px solid hsl(var(--border))" : "none",
        ...style,
      }}
      {...rest}
    >
      {children}
    </button>
  );
}

/* ─── Secondary Button ─── */
export function SecondaryBtn({
  onClick,
  children,
  style = {},
  className,
  type = "button",
  ...rest
}: {
  onClick?: () => void;
  children: ReactNode;
  style?: CSSProperties;
  className?: string;
  type?: "button" | "submit" | "reset";
  [key: string]: any;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-foreground/[0.03] px-4 py-2 text-[13px] font-semibold text-foreground transition-colors hover:bg-foreground/[0.06] focus-visible:outline-none",
        "w-full sm:w-auto",
        className,
      )}
      style={style}
      {...rest}
    >
      {children}
    </button>
  );
}

/* ─── Text Input ─── */
export function TextInput({
  value,
  onChange,
  placeholder,
  id,
  "aria-label": ariaLabel,
  mono = true,
  style = {},
  onKeyDown,
  className,
}: {
  value: string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  placeholder: string;
  id?: string;
  "aria-label"?: string;
  mono?: boolean;
  style?: CSSProperties;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  className?: string;
}) {
  return (
    <input
      id={id}
      aria-label={ariaLabel ?? placeholder}
      value={value}
      onChange={onChange}
      onKeyDown={onKeyDown}
      placeholder={placeholder}
      className={cn(
        "min-h-11 w-full rounded-lg border border-border bg-foreground/[0.03] px-3.5 py-2.5 text-sm text-foreground transition-colors placeholder:text-muted-foreground/70 focus-visible:border-primary focus-visible:outline-none",
        mono ? "font-mono" : "font-sans",
        className,
      )}
      style={style}
    />
  );
}

/* ─── Data Card ─── */
export function DataCard({
  label,
  value,
  sub,
  color = colors.primaryHex,
  icon,
}: {
  label: string;
  value: string | number;
  sub?: string;
  color?: string;
  icon?: ReactNode;
}) {
  return (
    <div className="surface-card min-w-0 p-3 sm:p-4">
      <div className="mb-2 flex items-center gap-2">
        {icon != null && icon !== "" && (
          <span className="flex size-7 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4" aria-hidden>
            {typeof icon === "string" ? <span className="text-base leading-none">{icon}</span> : icon}
          </span>
        )}
        <div className="truncate font-mono text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
          {label}
        </div>
      </div>
      <div className="font-display text-2xl font-bold leading-none sm:text-[28px]" style={{ color }}>
        {value}
      </div>
      {sub && <div className="mt-2 font-mono text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

/* ─── Empty State ─── */
export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-foreground/[0.02] px-6 py-12 text-center">
      <h3 className="mb-2 font-display text-base font-semibold text-foreground">{title}</h3>
      {description && <p className="mb-5 max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action}
    </div>
  );
}
