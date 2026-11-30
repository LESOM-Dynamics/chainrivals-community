import { listArticles } from "@/lib/server/briefs/queries";
import { absoluteUrl } from "@/lib/server/briefs/siteUrl";

export const runtime = "nodejs";
export const revalidate = 3600;

function escapeXml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export async function GET() {
  const result = await listArticles({ status: "published", limit: 30 });
  const articles = result.ok ? result.articles : [];
  const items = articles
    .map((a) => {
      const link = absoluteUrl(`/briefs/${a.slug}`);
      return `<item>
  <title>${escapeXml(a.title)}</title>
  <link>${escapeXml(link)}</link>
  <guid>${escapeXml(link)}</guid>
  <description>${escapeXml(a.excerpt || a.subtitle || "")}</description>
  ${a.published_at ? `<pubDate>${new Date(a.published_at).toUTCString()}</pubDate>` : ""}
</item>`;
    })
    .join("\n");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
<channel>
  <title>ChainRivals Signal</title>
  <link>${escapeXml(absoluteUrl("/briefs"))}</link>
  <description>Web3 security intelligence from ChainRivals.</description>
  <language>en</language>
  ${items}
</channel>
</rss>`;

  return new Response(xml, {
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}
