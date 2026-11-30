"use client";

import { useEffect } from "react";

/** Fire-and-forget view counter; does not block render. */
export function HitTracker({ slug }: { slug: string }) {
  useEffect(() => {
    const key = `briefs:viewed:${slug}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {
      /* private mode */
    }
    void fetch("/api/briefs/hit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug, kind: "view" }),
      keepalive: true,
    }).catch(() => undefined);
  }, [slug]);

  return null;
}
