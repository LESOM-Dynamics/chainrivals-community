"use client";

import { useState } from "react";
import { PrimaryBtn } from "@/components/shared-ui";

export function SubscribeForm({ source = "briefs" }: { source?: string }) {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "ok" | "error">("idle");
  const [message, setMessage] = useState("");

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStatus("loading");
    setMessage("");
    try {
      const res = await fetch("/api/briefs/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, source }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatus("error");
        setMessage(data.error || "Subscription failed.");
        return;
      }
      setStatus("ok");
      setMessage(
        data.pending
          ? "Check your inbox to confirm your subscription."
          : "You are already subscribed.",
      );
      setEmail("");
    } catch {
      setStatus("error");
      setMessage("Network error. Try again.");
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex w-full flex-col gap-3 sm:flex-row sm:items-start">
      <label className="sr-only" htmlFor="briefs-email">
        Email
      </label>
      <input
        id="briefs-email"
        type="email"
        required
        autoComplete="email"
        placeholder="you@protocol.xyz"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        className="min-h-11 w-full flex-1 rounded-lg border border-border bg-foreground/[0.03] px-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      />
      <PrimaryBtn type="submit" disabled={status === "loading"} className="sm:w-auto">
        {status === "loading" ? "Sending…" : "Subscribe"}
      </PrimaryBtn>
      {message ? (
        <p
          className={`w-full text-sm sm:basis-full ${status === "error" ? "text-red-400" : "text-muted-foreground"}`}
          role="status"
        >
          {message}
        </p>
      ) : null}
    </form>
  );
}
