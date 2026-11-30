interface LogoProps {
  /** Size in pixels */
  size?: number;
  /** Show wordmark "ChainRivals" */
  showWordmark?: boolean;
  /** Optional className for the wrapper */
  className?: string;
}

export const LOGO_SRC = "/logo.png";

export function Logo({
  size = 32,
  showWordmark = false,
  className = "",
}: LogoProps) {
  return (
    <div className={`flex shrink-0 items-center gap-2 ${className}`}>
      <img
        src={LOGO_SRC}
        alt=""
        width={size}
        height={size}
        className="shrink-0 object-contain"
      />
      {showWordmark && (
        <span className="font-display text-sm font-bold tracking-tight text-foreground">
          ChainRivals
        </span>
      )}
    </div>
  );
}
