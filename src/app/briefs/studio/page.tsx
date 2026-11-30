"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { authFetch } from "@/lib/authFetch";
import { EmptyState, PrimaryBtn, SecondaryBtn, Spinner } from "@/components/shared-ui";

interface StudioArticle {
  id: string;
  slug: string;
  title: string;
  status: string;
  category_slug: string;
  view_count: number;
  cta_clicks: number;
  updated_at: string;
}

interface Metrics {
  published: number;
  drafts: number;
  totalViews: number;
  totalCtaClicks: number;
  activeSubscribers: number;
  topArticles: Array<{ slug: string; title: string; view_count: number }>;
}

export default function BriefsStudioPage() {
  const { user, loading: authLoading, openAuthDialog } = useAuth();
  const [articles, setArticles] = useState<StudioArticle[]>([]);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!user) {
      setArticles([]);
      setMetrics(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const [listRes, metricsRes] = await Promise.all([
        authFetch("/api/briefs/studio/articles?status=any&limit=50"),
        authFetch("/api/briefs/studio/articles?metrics=1"),
      ]);
      const listData = await listRes.json().catch(() => ({}));
      const metricsData = await metricsRes.json().catch(() => ({}));
      if (!listRes.ok) {
        setError(listData.error || "Unable to load articles.");
        setArticles([]);
      } else {
        setArticles(listData.articles || []);
      }
      if (metricsRes.ok) setMetrics(metricsData);
    } catch {
      setError("Network error loading studio.");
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
      <div className="px-[var(--page-gutter)] py-12">
        <EmptyState
          title="Sign in to open Signal Studio"
          description="Editors and admins can draft and publish ChainRivals Signal articles here."
          action={
            <PrimaryBtn onClick={() => openAuthDialog()}>Sign in</PrimaryBtn>
          }
        />
      </div>
    );
  }

  if (error) {
    return (
      <div className="px-[var(--page-gutter)] py-12">
        <EmptyState
          title="Studio unavailable"
          description={error}
          action={
            <SecondaryBtn onClick={() => void refresh()}>Retry</SecondaryBtn>
          }
        />
      </div>
    );
  }

  return (
    <div className="px-[var(--page-gutter)] py-8 md:py-10">
      <div className="mx-auto max-w-content">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">Signal Studio</p>
            <h1 className="mt-2 font-display text-2xl font-semibold">Editorial dashboard</h1>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/briefs/studio/subscribers">
              <SecondaryBtn>Subscribers</SecondaryBtn>
            </Link>
            <Link href="/briefs/studio/articles/new">
              <PrimaryBtn>New article</PrimaryBtn>
            </Link>
          </div>
        </div>

        {metrics ? (
          <div className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-5">
            {[
              ["Published", metrics.published],
              ["Drafts", metrics.drafts],
              ["Views", metrics.totalViews],
              ["CTA clicks", metrics.totalCtaClicks],
              ["Subscribers", metrics.activeSubscribers],
            ].map(([label, value]) => (
              <div key={String(label)} className="border border-border bg-foreground/[0.02] px-3 py-3">
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
              </div>
            ))}
          </div>
        ) : null}

        <section className="mt-10">
          <h2 className="text-sm font-semibold uppercase tracking-[0.12em] text-muted-foreground">Articles</h2>
          <div className="mt-4 divide-y divide-border border border-border">
            {articles.length === 0 ? (
              <p className="p-6 text-sm text-muted-foreground">No articles yet. Create your first briefing.</p>
            ) : (
              articles.map((a) => (
                <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <Link href={`/briefs/studio/articles/${a.id}`} className="font-medium hover:text-primary">
                      {a.title}
                    </Link>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {a.status} · {a.category_slug} · {a.view_count} views · {a.cta_clicks} CTAs
                    </p>
                  </div>
                  <div className="flex gap-2 text-xs">
                    {a.status === "published" ? (
                      <Link href={`/briefs/${a.slug}`} className="text-muted-foreground hover:text-foreground">
                        View
                      </Link>
                    ) : null}
                    <Link href={`/briefs/studio/articles/${a.id}`} className="font-semibold text-primary">
                      Edit
                    </Link>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {metrics?.topArticles?.length ? (
          <section className="mt-10">
            <h2 className="text-sm font-semibold uppercase tracking-[0.12em] text-muted-foreground">Most read</h2>
            <ul className="mt-3 space-y-2 text-sm">
              {metrics.topArticles.map((a) => (
                <li key={a.slug} className="flex justify-between gap-3">
                  <Link href={`/briefs/${a.slug}`} className="hover:text-primary">
                    {a.title}
                  </Link>
                  <span className="tabular-nums text-muted-foreground">{a.view_count}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
