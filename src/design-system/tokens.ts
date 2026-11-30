/**
 * ChainRivals Design System Tokens
 * Use these instead of inline hex colors and magic numbers.
 */

/** Spacing scale (px): 0, 4, 8, 12, 16, 24, 32, 48, 64, 72 */
export const spacing = {
  0: 0,
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  12: 48,
  16: 64,
  18: 72,
} as const;

/** Border radius */
export const radius = {
  sm: 4,
  md: 6,
  lg: 8,
  xl: 12,
} as const;

/** Typography sizes */
export const fontSize = {
  xs: 9,
  sm: 10,
  base: 12,
  md: 13,
  lg: 16,
  xl: 22,
  "2xl": 28,
  "3xl": 36,
} as const;

/** Colors — reference CSS variables; hex fallbacks for inline styles / SVG. */
export const colors = {
  bg: "hsl(var(--background))",
  card: "hsl(var(--card))",
  border: "hsl(var(--border))",
  fg: "hsl(var(--foreground))",
  muted: "hsl(var(--muted-foreground))",
  primary: "hsl(var(--primary))",
  /** Cyan signal — logo-aligned primary */
  primaryHex: "#22d3ee",
  brandViolet: "hsl(var(--brand-violet))",
  brandVioletHex: "#7c3aed",
  safe: "hsl(var(--safe))",
  /** Controlled green for verified / safe states */
  safeHex: "#22c55e",
  destructive: "hsl(var(--destructive))",
  gradient: "linear-gradient(135deg, #22d3ee, #3b82f6)",
  gradientHover: "linear-gradient(135deg, #67e8f9, #60a5fa)",
} as const;

/** Alias for drop-in replacement of const C = { ... } */
export const theme = colors;
