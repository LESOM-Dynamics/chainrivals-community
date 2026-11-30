"use client";

import { LazyScanner } from "@/lib/lazy-views";

export default function HomePage() {
  return (
    <div data-tour="page-home">
      <LazyScanner />
    </div>
  );
}
