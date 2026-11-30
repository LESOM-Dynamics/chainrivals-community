"use client";

import { useState } from "react";

export function ShareLinks({ url, title }: { url: string; title: string }) {
  const [copied, setCopied] = useState(false);
  const encoded = encodeURIComponent(url);
  const text = encodeURIComponent(title);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* ignore */
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="text-muted-foreground">Share</span>
      <a
        href={`https://twitter.com/intent/tweet?url=${encoded}&text=${text}`}
        target="_blank"
        rel="noopener noreferrer"
        className="rounded-md border border-border px-2.5 py-1.5 font-medium text-foreground hover:bg-foreground/[0.04]"
      >
        X
      </a>
      <a
        href={`https://www.linkedin.com/sharing/share-offsite/?url=${encoded}`}
        target="_blank"
        rel="noopener noreferrer"
        className="rounded-md border border-border px-2.5 py-1.5 font-medium text-foreground hover:bg-foreground/[0.04]"
      >
        LinkedIn
      </a>
      <button
        type="button"
        onClick={copy}
        className="rounded-md border border-border px-2.5 py-1.5 font-medium text-foreground hover:bg-foreground/[0.04]"
      >
        {copied ? "Copied" : "Copy link"}
      </button>
    </div>
  );
}
