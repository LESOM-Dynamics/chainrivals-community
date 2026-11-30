"use client";

import { LazySimEngine } from "@/lib/lazy-views";

export default function SimulationPage() {
  return (
    <div data-tour="page-simulation">
      <LazySimEngine />
    </div>
  );
}
