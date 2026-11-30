"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { authFetch } from "@/lib/authFetch";
import { ArticleBody } from "@/components/briefs/ArticleBody";
import { PrimaryBtn, SecondaryBtn, Spinner } from "@/components/shared-ui";
import {
  BRIEF_CATEGORY_SLUGS,
  BRIEF_CONFIDENCES,
  BRIEF_CTA_PRODUCTS,
  BRIEF_STATUSES,
} from "@/lib/briefs/taxonomy";

type FormState = {
  slug: string;
  title: string;
  subtitle: string;
  excerpt: string;
  body_md: string;
  status: string;
  category_slug: string;
  author_name: string;
  author_bio: string;
  confidence: string;
  featured: boolean;
  breaking: boolean;
  hero_image_url: string;
  hero_alt: string;
  seo_title: string;
  seo_description: string;
  canonical_url: string;
  tags: string;
  cta_product: string;
  cta_label: string;
  cta_href: string;
};

const EMPTY: FormState = {
  slug: "",
  title: "",
  subtitle: "",
  excerpt: "",
  body_md: "",
  status: "draft",
  category_slug: "security-briefings",
  author_name: "ChainRivals",
  author_bio: "",
  confidence: "analysis",
  featured: false,
  breaking: false,
  hero_image_url: "",
  hero_alt: "",
  seo_title: "",
  seo_description: "",
  canonical_url: "",
  tags: "",
  cta_product: "none",
  cta_label: "",
  cta_href: "",
};

function slugify(title: string) {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 120);
}

export default function BriefsStudioEditorPage() {
  const { id } = useParams<{ id: string }>();
  const isNew = id === "new";
  const router = useRouter();
  const { user, loading: authLoading, openAuthDialog } = useAuth();
  const [form, setForm] = useState<FormState>(EMPTY);
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(false);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    if (!user || isNew) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await authFetch(`/api/briefs/studio/articles/${id}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Failed to load article.");
        return;
      }
      const a = data.article;
      setForm({
        slug: a.slug || "",
        title: a.title || "",
        subtitle: a.subtitle || "",
        excerpt: a.excerpt || "",
        body_md: a.body_md || "",
        status: a.status || "draft",
        category_slug: a.category_slug || "security-briefings",
        author_name: a.author_name || "ChainRivals",
        author_bio: a.author_bio || "",
        confidence: a.confidence || "analysis",
        featured: Boolean(a.featured),
        breaking: Boolean(a.breaking),
        hero_image_url: a.hero_image_url || "",
        hero_alt: a.hero_alt || "",
        seo_title: a.seo_title || "",
        seo_description: a.seo_description || "",
        canonical_url: a.canonical_url || "",
        tags: Array.isArray(a.tags) ? a.tags.join(", ") : "",
        cta_product: a.cta_product || "none",
        cta_label: a.cta_label || "",
        cta_href: a.cta_href || "",
      });
    } catch {
      setError("Network error.");
    } finally {
      setLoading(false);
    }
  }, [user, isNew, id]);

  useEffect(() => {
    void load();
  }, [load]);

  const payload = useMemo(
    () => ({
      ...form,
      subtitle: form.subtitle || null,
      author_bio: form.author_bio || null,
      hero_image_url: form.hero_image_url || null,
      hero_alt: form.hero_alt || null,
      seo_title: form.seo_title || null,
      seo_description: form.seo_description || null,
      canonical_url: form.canonical_url || null,
      cta_label: form.cta_label || null,
      cta_href: form.cta_href || null,
      tags: form.tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
    }),
    [form],
  );

  async function save(nextStatus?: string) {
    if (!user) return;
    setSaving(true);
    setError("");
    setMessage("");
    const body = { ...payload, status: nextStatus || form.status };
    if (!body.slug && body.title) body.slug = slugify(body.title);
    try {
      const res = await authFetch(
        isNew ? "/api/briefs/studio/articles" : `/api/briefs/studio/articles/${id}`,
        {
          method: isNew ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Save failed.");
        return;
      }
      setMessage(body.status === "published" ? "Published." : "Saved.");
      if (isNew && data.article?.id) {
        router.replace(`/briefs/studio/articles/${data.article.id}`);
      } else if (data.article) {
        setForm((f) => ({ ...f, status: data.article.status, slug: data.article.slug }));
      }
    } catch {
      setError("Network error while saving.");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (isNew || !user) return;
    if (!window.confirm("Delete this article permanently?")) return;
    const res = await authFetch(`/api/briefs/studio/articles/${id}`, { method: "DELETE" });
    if (res.ok) router.push("/briefs/studio");
    else {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Delete failed.");
    }
  }

  function setField<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((f) => {
      const next = { ...f, [key]: value };
      if (key === "title" && isNew && (!f.slug || f.slug === slugify(f.title))) {
        next.slug = slugify(String(value));
      }
      return next;
    });
  }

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
        <p className="text-sm text-muted-foreground">Sign in to edit Signal articles.</p>
        <div className="mt-4 flex justify-center">
          <PrimaryBtn onClick={() => openAuthDialog()}>Sign in</PrimaryBtn>
        </div>
      </div>
    );
  }

  const fieldClass =
    "mt-1 w-full rounded-lg border border-border bg-foreground/[0.03] px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40";

  return (
    <div className="px-[var(--page-gutter)] py-8">
      <div className="mx-auto max-w-content">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link href="/briefs/studio" className="text-xs text-muted-foreground hover:text-foreground">
              ← Studio
            </Link>
            <h1 className="mt-2 font-display text-2xl font-semibold">
              {isNew ? "New article" : "Edit article"}
            </h1>
          </div>
          <div className="flex flex-wrap gap-2">
            <SecondaryBtn onClick={() => setPreview((p) => !p)}>
              {preview ? "Edit" : "Preview"}
            </SecondaryBtn>
            <SecondaryBtn disabled={saving} onClick={() => void save("draft")}>
              Save draft
            </SecondaryBtn>
            <PrimaryBtn disabled={saving} onClick={() => void save("published")}>
              Publish
            </PrimaryBtn>
          </div>
        </div>

        {error ? <p className="mt-4 text-sm text-red-400">{error}</p> : null}
        {message ? <p className="mt-4 text-sm text-muted-foreground">{message}</p> : null}

        {preview ? (
          <div className="mt-8 max-w-3xl">
            <h2 className="font-display text-3xl font-semibold">{form.title || "Untitled"}</h2>
            {form.subtitle ? <p className="mt-2 text-muted-foreground">{form.subtitle}</p> : null}
            <div className="mt-8">
              <ArticleBody markdown={form.body_md || "_Nothing to preview._"} />
            </div>
          </div>
        ) : (
          <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_280px]">
            <div className="space-y-4">
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Title
                <input className={fieldClass} value={form.title} onChange={(e) => setField("title", e.target.value)} />
              </label>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Subtitle
                <input className={fieldClass} value={form.subtitle} onChange={(e) => setField("subtitle", e.target.value)} />
              </label>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Excerpt
                <textarea
                  className={fieldClass}
                  rows={2}
                  value={form.excerpt}
                  onChange={(e) => setField("excerpt", e.target.value)}
                />
              </label>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Body (Markdown)
                <textarea
                  className={`${fieldClass} min-h-[420px] font-mono text-[13px]`}
                  value={form.body_md}
                  onChange={(e) => setField("body_md", e.target.value)}
                />
              </label>
            </div>

            <aside className="space-y-3">
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Slug
                <input className={fieldClass} value={form.slug} onChange={(e) => setField("slug", e.target.value)} />
              </label>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Status
                <select className={fieldClass} value={form.status} onChange={(e) => setField("status", e.target.value)}>
                  {BRIEF_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Category
                <select
                  className={fieldClass}
                  value={form.category_slug}
                  onChange={(e) => setField("category_slug", e.target.value)}
                >
                  {BRIEF_CATEGORY_SLUGS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Confidence
                <select
                  className={fieldClass}
                  value={form.confidence}
                  onChange={(e) => setField("confidence", e.target.value)}
                >
                  {BRIEF_CONFIDENCES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Author
                <input
                  className={fieldClass}
                  value={form.author_name}
                  onChange={(e) => setField("author_name", e.target.value)}
                />
              </label>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Author bio
                <textarea
                  className={fieldClass}
                  rows={2}
                  value={form.author_bio}
                  onChange={(e) => setField("author_bio", e.target.value)}
                />
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.featured}
                  onChange={(e) => setField("featured", e.target.checked)}
                />
                Featured
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.breaking}
                  onChange={(e) => setField("breaking", e.target.checked)}
                />
                Breaking
              </label>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Hero image URL
                <input
                  className={fieldClass}
                  value={form.hero_image_url}
                  onChange={(e) => setField("hero_image_url", e.target.value)}
                  placeholder="https://…"
                />
              </label>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Hero alt
                <input className={fieldClass} value={form.hero_alt} onChange={(e) => setField("hero_alt", e.target.value)} />
              </label>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Tags (comma-separated)
                <input className={fieldClass} value={form.tags} onChange={(e) => setField("tags", e.target.value)} />
              </label>
              <div className="border-t border-border pt-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">SEO</p>
                <label className="mt-2 block text-xs text-muted-foreground">
                  SEO title
                  <input
                    className={fieldClass}
                    value={form.seo_title}
                    onChange={(e) => setField("seo_title", e.target.value)}
                  />
                </label>
                <label className="mt-2 block text-xs text-muted-foreground">
                  SEO description
                  <textarea
                    className={fieldClass}
                    rows={2}
                    value={form.seo_description}
                    onChange={(e) => setField("seo_description", e.target.value)}
                  />
                </label>
                <label className="mt-2 block text-xs text-muted-foreground">
                  Canonical URL
                  <input
                    className={fieldClass}
                    value={form.canonical_url}
                    onChange={(e) => setField("canonical_url", e.target.value)}
                  />
                </label>
              </div>
              <div className="border-t border-border pt-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">CTA</p>
                <label className="mt-2 block text-xs text-muted-foreground">
                  Product
                  <select
                    className={fieldClass}
                    value={form.cta_product}
                    onChange={(e) => setField("cta_product", e.target.value)}
                  >
                    {BRIEF_CTA_PRODUCTS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="mt-2 block text-xs text-muted-foreground">
                  Label
                  <input
                    className={fieldClass}
                    value={form.cta_label}
                    onChange={(e) => setField("cta_label", e.target.value)}
                  />
                </label>
                <label className="mt-2 block text-xs text-muted-foreground">
                  Href
                  <input
                    className={fieldClass}
                    value={form.cta_href}
                    onChange={(e) => setField("cta_href", e.target.value)}
                  />
                </label>
              </div>
              {!isNew ? (
                <SecondaryBtn onClick={() => void remove()} className="w-full text-red-400">
                  Delete
                </SecondaryBtn>
              ) : null}
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
