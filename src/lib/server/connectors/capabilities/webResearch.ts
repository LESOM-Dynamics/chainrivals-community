import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { findInstallationsForCapability } from "../resolve";
import { getConnector } from "../registry";
import type { ModuleId, NormalizedResearchHit, ResearchQuery } from "../types";

export async function runWebResearch(opts: {
  query: ResearchQuery;
  orgId?: string | null;
  moduleId?: ModuleId;
  providers?: string[];
  persist?: boolean;
  exploitRef?: string;
}): Promise<{ hits: NormalizedResearchHit[]; providersUsed: string[]; errors: string[] }> {
  const moduleId = opts.moduleId || "exploit_intel";
  const matched = await findInstallationsForCapability("web_research.search", moduleId, opts.orgId);
  const filtered = opts.providers?.length
    ? matched.filter((m) => opts.providers!.includes(m.installation.provider_id))
    : matched;

  const hits: NormalizedResearchHit[] = [];
  const providersUsed: string[] = [];
  const errors: string[] = [];

  const runProvider = async (providerId: string, credentials: Record<string, string>) => {
    const adapter = getConnector(providerId);
    if (!adapter?.search) return;
    try {
      const results = await adapter.search(opts.query, credentials);
      hits.push(...results);
      providersUsed.push(providerId);
    } catch (error: any) {
      errors.push(`${adapter.manifest.name}: ${error?.message || "search failed"}`);
    }
  };

  await Promise.all(
    filtered.map(({ installation, credentials }) => runProvider(installation.provider_id, credentials)),
  );

  // Env fallback when Marketplace install is missing for that provider
  const used = new Set(providersUsed);
  const want = (id: string) => !opts.providers?.length || opts.providers.includes(id);
  if (want("exa") && !used.has("exa") && !filtered.some((m) => m.installation.provider_id === "exa") && process.env.EXA_API_KEY) {
    await runProvider("exa", { api_key: process.env.EXA_API_KEY });
  }
  if (want("tavily") && !used.has("tavily") && !filtered.some((m) => m.installation.provider_id === "tavily") && process.env.TAVILY_API_KEY) {
    await runProvider("tavily", { api_key: process.env.TAVILY_API_KEY });
  }

  const deduped = dedupeHits(hits).sort((a, b) => (b.score || 0) - (a.score || 0));

  if (opts.persist && opts.orgId && deduped.length) {
    const admin = getSupabaseAdmin();
    if (admin) {
      for (const hit of deduped.slice(0, 40)) {
        const { data: existing } = await admin
          .from("research_hits")
          .select("id")
          .eq("org_id", opts.orgId)
          .eq("url", hit.url)
          .maybeSingle();
        const row = {
          org_id: opts.orgId,
          provider_id: hit.provider,
          url: hit.url,
          title: hit.title,
          snippet: hit.snippet,
          published_at: hit.publishedAt || null,
          retrieved_at: hit.retrievedAt,
          verification_status: "unverified_web" as const,
          score: hit.score ?? null,
          exploit_ref: opts.exploitRef || null,
        };
        if (existing?.id) {
          await admin.from("research_hits").update(row).eq("id", existing.id);
        } else {
          await admin.from("research_hits").insert(row);
        }
      }
    }
  }

  return { hits: deduped, providersUsed, errors };
}

function dedupeHits(hits: NormalizedResearchHit[]): NormalizedResearchHit[] {
  const seen = new Set<string>();
  const out: NormalizedResearchHit[] = [];
  for (const hit of hits) {
    const key = hit.url.replace(/\/$/, "").toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(hit);
  }
  return out;
}

export function buildExploitResearchQuery(input: {
  protocol: string;
  type?: string;
  chain?: string;
  date?: string;
}): ResearchQuery {
  const parts = [
    input.protocol,
    input.type,
    "exploit",
    "hack",
    "security incident",
    input.chain,
    input.date ? `${input.date}` : "",
  ].filter(Boolean);
  return {
    query: parts.join(" "),
    intent: "enrich_incident",
    entities: { protocol: input.protocol, chain: input.chain },
    filters: {
      maxResults: 8,
      domains: [
        "rekt.news",
        "immunefi.com",
        "medium.com",
        "github.com",
        "nvd.nist.gov",
        "blocksec.com",
        "peckshield.com",
      ],
    },
    prefer: { depth: "standard" },
  };
}
