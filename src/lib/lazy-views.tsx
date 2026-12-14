"use client";

import dynamic from "next/dynamic";
import { NavRouteFallback } from "@/components/layout/NavRouteFallback";

/** Lazy main views — `next/dynamic` options must be object literals (Next.js compiler). */
export const LazyScanner = dynamic(() => import("@/views/Scanner"), {
  loading: () => <NavRouteFallback />,
  ssr: false,
});

export const LazyThreatMonitor = dynamic(
  () => import("@/views/ThreatMonitor"),
  {
    loading: () => <NavRouteFallback />,
    ssr: false,
  },
);

export const LazyExploitIntel = dynamic(
  () => import("@/views/ExploitIntel"),
  {
    loading: () => <NavRouteFallback />,
    ssr: false,
  },
);

export const LazyCompute = dynamic(
  () => import("@/views/Compute"),
  {
    loading: () => <NavRouteFallback />,
    ssr: false,
  },
);

export const LazyConnectors = dynamic(
  () => import("@/views/Connectors"),
  {
    loading: () => <NavRouteFallback />,
    ssr: false,
  },
);

export const LazySimEngine = dynamic(() => import("@/views/SimEngine"), {
  loading: () => <NavRouteFallback />,
  ssr: false,
});

export const LazyLeaderboard = dynamic(
  () => import("@/views/Leaderboard"),
  {
    loading: () => <NavRouteFallback />,
    ssr: false,
  },
);

export const LazyHistory = dynamic(() => import("@/views/History"), {
  loading: () => <NavRouteFallback />,
  ssr: false,
});
