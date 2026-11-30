"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { authFetch } from "@/lib/authFetch";
import { PrimaryBtn, SecondaryBtn, Spinner } from "@/components/shared-ui";

interface SubRow {
  id: string;
  email: string;
  status: string;
  source: string | null;
  created_at: string;
  confirmed_at: string | null;
}

export default function BriefsSubscribersPage() {
  const { user, loading: authLoading, openAuthDialog } = useAuth();
  const [rows, setRows] = useState<SubRow[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await authFetch("/api/briefs/studio/subscribers");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Unable to load subscribers.");
        setRows([]);
      } else {
        setRows(data.subscribers || []);
      }
    } catch {
      setError("Network error.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (authLoading || loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Spinner />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="px-[var(--page-gutter)] py-12 text-center">
        <p className="text-sm text-muted-foreground">Sign in required.</p>
        <div className="mt-4 flex justify-center">
          <PrimaryBtn onClick={() => openAuthDialog()}>Sign in</PrimaryBtn>
        </div>
      </div>
    );
  }

  return (
    <div className="px-[var(--page-gutter)] py-8">
      <div className="mx-auto max-w-content">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link href="/briefs/studio" className="text-xs text-muted-foreground hover:text-foreground">
              ← Studio
            </Link>
            <h1 className="mt-2 font-display text-2xl font-semibold">Subscribers</h1>
          </div>
          <SecondaryBtn
            onClick={async () => {
              const res = await authFetch("/api/briefs/studio/subscribers?format=csv");
              if (!res.ok) return;
              const blob = await res.blob();
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = "briefs-subscribers.csv";
              a.click();
              URL.revokeObjectURL(url);
            }}
          >
            Export CSV
          </SecondaryBtn>
        </div>
        {error ? <p className="mt-4 text-sm text-red-400">{error}</p> : null}
        <div className="mt-6 overflow-x-auto border border-border">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-border bg-foreground/[0.03] text-xs uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-semibold">Email</th>
                <th className="px-3 py-2 font-semibold">Status</th>
                <th className="px-3 py-2 font-semibold">Source</th>
                <th className="px-3 py-2 font-semibold">Created</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-3 py-8 text-muted-foreground">
                    No subscribers yet.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.id} className="border-b border-border/70">
                    <td className="px-3 py-2">{r.email}</td>
                    <td className="px-3 py-2">{r.status}</td>
                    <td className="px-3 py-2 text-muted-foreground">{r.source || "—"}</td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {new Date(r.created_at).toLocaleDateString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
