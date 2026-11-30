import type { BriefConfidence } from "@/lib/briefs/taxonomy";

const LABELS: Record<BriefConfidence, string> = {
  verified: "Verified",
  reported: "Reported",
  analysis: "Analysis",
  opinion: "Opinion",
  announcement: "Announcement",
};

export function ConfidenceBadge({ confidence }: { confidence: BriefConfidence | string }) {
  const label = LABELS[confidence as BriefConfidence] || confidence;
  return (
    <span className="rounded border border-border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
      {label}
    </span>
  );
}
