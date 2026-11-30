"use client";

import { Suspense } from "react";
import { LazyConnectors } from "@/lib/lazy-views";
import { NavRouteFallback } from "@/components/layout/NavRouteFallback";

export default function ConnectorsPage() {
  return (
    <div data-tour="page-connectors">
      <Suspense fallback={<NavRouteFallback />}>
        <LazyConnectors />
      </Suspense>
    </div>
  );
}
