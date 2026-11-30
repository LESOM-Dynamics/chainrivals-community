import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans, IBM_Plex_Mono } from "next/font/google";
import "@/index.css";
import { Providers } from "./providers";
import { SiteShell } from "@/components/layout/SiteShell";

const plexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-ibm-plex-sans",
  display: "swap",
});

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-ibm-plex-mono",
  display: "swap",
});

const ogImage =
  "https://storage.googleapis.com/gpt-engineer-file-uploads/bgBIQ8DUZnTLKLAjieMKNQ7XNLV2/social-images/social-1773571684703-ChainRivals-logo_removebg.webp";

export const metadata: Metadata = {
  title: "ChainRivals — Smart Contract Security Auditor",
  description:
    "AI-powered smart contract vulnerability scanner. Forensic security analysis for EVM chain contracts.",
  openGraph: {
    type: "website",
    title: "ChainRivals — Smart Contract Security Auditor",
    description:
      "AI-powered smart contract vulnerability scanner. Forensic security analysis for EVM chain contracts.",
    images: [{ url: ogImage }],
  },
  twitter: {
    card: "summary_large_image",
    title: "ChainRivals — Smart Contract Security Auditor",
    description:
      "AI-powered smart contract vulnerability scanner. Forensic security analysis for EVM chain contracts.",
    images: [ogImage],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0a0c10",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning className={`${plexSans.variable} ${plexMono.variable}`}>
      <body className="min-h-dvh antialiased font-sans">
        <Providers>
          <SiteShell>{children}</SiteShell>
        </Providers>
      </body>
    </html>
  );
}
