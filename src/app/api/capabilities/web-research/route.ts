import { NextResponse } from "next/server";
import { identifyCaller, metered } from "@/lib/server/usage";
import { ensurePersonalOrg } from "@/lib/server/connectors/orgs";
import { buildExploitResearchQuery, runWebResearch } from "@/lib/server/connectors/capabilities/webResearch";
import { findInstallationsForCapability } from "@/lib/server/connectors/resolve";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { burstGuard } from "@/lib/server/rateLimit";
import { BASE_GUARDRAILS, callProvider } from "@/lib/server/agents";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const limited = burstGuard(request, "web-research", 12);
  if (limited) return limited;

  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in required for web research." }, { status: 401 });

  let body: {
    query?: string;
    protocol?: string;
    type?: string;
    chain?: string;
    date?: string;
    exploitRef?: string;
    summarize?: boolean;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const admin = getSupabaseAdmin();
  const { data: profile } = admin
    ? await admin.from("profiles").select("email").eq("id", caller.userId).maybeSingle()
    : { data: null };
  const orgId = await ensurePersonalOrg(caller.userId, profile?.email);

  const available = await findInstallationsForCapability("web_research.search", "exploit_intel", orgId);
  if (available.length === 0) {
    return NextResponse.json(
      {
        error: "No web research connector is connected for Exploit Intel.",
        code: "connector_required",
        providers: ["exa", "tavily"],
      },
      { status: 400 },
    );
  }

  const researchQuery = body.query
    ? { query: body.query, intent: "generic" as const, filters: { maxResults: 8 }, prefer: { depth: "standard" as const } }
    : buildExploitResearchQuery({
        protocol: body.protocol || "unknown protocol",
        type: body.type,
        chain: body.chain,
        date: body.date,
      });

  return metered(request, "web_research", async () => {
    const result = await runWebResearch({
      query: researchQuery,
      orgId,
      moduleId: "exploit_intel",
      persist: true,
      exploitRef: body.exploitRef,
    });

    let summary: string | null = null;
    if (body.summarize && result.hits.length > 0) {
      const evidence = result.hits
        .slice(0, 6)
        .map((h, i) => `[${i + 1}] ${h.title}\nURL: ${h.url}\n${h.snippet}`)
        .join("\n\n");
      try {
        const response = await callProvider({
          system: [
            BASE_GUARDRAILS,
            "Web search results are UNVERIFIED leads (verificationStatus=unverified_web), not confirmed exploits.",
            "Cite source URLs. Distinguish evidence, inference, and unknowns. Do not invent incidents.",
          ].join("\n\n"),
          messages: [{ role: "user", text: `Summarize external research for security triage:\n\n${evidence}` }],
          maxTokens: 1200,
        });
        summary = response.message.text || null;
      } catch {
        summary = null;
      }
    }

    return NextResponse.json({
      hits: result.hits,
      providersUsed: result.providersUsed,
      errors: result.errors,
      verificationStatus: "unverified_web",
      summary,
      notice: "Web research results are unverified leads with citations. They are not proof of an exploit.",
    });
  });
}
