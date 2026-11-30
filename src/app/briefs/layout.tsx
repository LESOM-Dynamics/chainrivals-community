import type { Metadata } from "next";
import { organizationJsonLd } from "@/lib/server/briefs/seo";

export const metadata: Metadata = {
  title: {
    default: "ChainRivals Signal — Web3 Security Intelligence",
    template: "%s — ChainRivals Signal",
  },
  description:
    "Web3 security intelligence from ChainRivals — briefings, threat analysis, exploit breakdowns, and guides.",
};

export default function BriefsLayout({ children }: { children: React.ReactNode }) {
  const org = organizationJsonLd();
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(org) }}
      />
      {children}
    </>
  );
}
