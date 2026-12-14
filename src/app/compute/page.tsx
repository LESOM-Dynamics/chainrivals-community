"use client";

import { Suspense } from "react";
import { LazyCompute } from "@/lib/lazy-views";
import { NavRouteFallback } from "@/components/layout/NavRouteFallback";

export default function ComputePage() {
  return (
    <div data-tour="page-compute">
      <Suspense fallback={<NavRouteFallback />}>
        <LazyCompute />
      </Suspense>
    </div>
  );
}
