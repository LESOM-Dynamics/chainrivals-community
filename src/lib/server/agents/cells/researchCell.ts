import { z } from "zod";
import { defineAgent, parallel, runAgent } from "..";
import { boundEvidence, buildSystemPrompt } from "../guardrails";
import { classifyAddress, fetchProgramSource, getAuditRulePack, threatIntelLookup } from "../tools";

const SharedInput = z.object({
  address: z.string().min(1),
  chain: z.string().min(1),
  chainId: z.string().optional(),
  ecosystem: z.string().min(1),
  contractName: z.string().optional(),
  evidence: z.string().optional(),
  evidenceNote: z.string().optional(),
});
export type ResearchInput = z.infer<typeof SharedInput>;

const Severity = z.enum(["critical", "high", "medium", "low", "info"]);

const VulnerabilityOutput = z.object({
  findings: z.array(z.object({
    title: z.string(),
    severity: Severity,
    confidence: z.number(),
    evidence: z.string(),
    whyItMatters: z.string(),
    safeRemediation: z.string(),
  })).default([]),
  limitations: z.array(z.string()).default([]),
});

const ThreatPatternsOutput = z.object({
  patterns: z.array(z.object({
    pattern: z.string(),
    relevance: z.enum(["high", "medium", "low"]),
    confidence: z.number(),
    evidence: z.string(),
    monitoringSignal: z.string(),
  })).default([]),
  coverage: z.string().default(""),
  limitations: z.array(z.string()).default([]),
});

const ProvenanceOutput = z.object({
  evidenceGrade: z.enum(["A", "B", "C", "D"]),
  verifiedFacts: z.array(z.string()).default([]),
  evidenceGaps: z.array(z.string()).default([]),
  nextValidation: z.array(z.string()).default([]),
});

const ReviewOutput = z.object({
  verdict: z.enum(["needs-human-review", "no-high-confidence-finding", "priority-review"]),
  summary: z.string(),
  confidence: z.number(),
  priorityFindings: z.array(z.object({
    title: z.string(),
    severity: Severity,
    evidence: z.string(),
    action: z.string(),
  })).default([]),
  rejectedClaims: z.array(z.string()).default([]),
  safeNextSteps: z.array(z.string()).default([]),
});

function contextBlock(input: ResearchInput): string {
  return [
    `Address: ${input.address}`,
    `Chain: ${input.chain}`,
    ...(input.chainId ? [`ChainId: ${input.chainId}`] : []),
    `Ecosystem: ${input.ecosystem}`,
    `Contract/program: ${input.contractName || "Unknown"}`,
    `Evidence limitation: ${input.evidenceNote || "None stated"}`,
    "",
    "OBSERVABLE EVIDENCE:",
    boundEvidence(input.evidence),
  ].join("\n");
}

const vulnerabilityAnalyst = defineAgent({
  name: "vulnerabilityAnalyst",
  system: buildSystemPrompt(
    "Vulnerability analyst in a read-only smart-contract review.",
    [
      "Identify defensively relevant code patterns, severity, confidence, direct evidence, and safe remediation.",
      "If evidence is insufficient, say so in `limitations` and do not fabricate findings.",
      "You may call getAuditRulePack once for the target ecosystem when it improves accuracy; pass the ChainId from the context block when present so chain-specific rules are included.",
      "Return valid JSON only, matching the requested schema exactly.",
    ],
  ),
  input: SharedInput,
  output: VulnerabilityOutput,
  tools: [getAuditRulePack],
  maxTokens: 2200,
  maxToolIterations: 2,
  buildPrompt: (input) => `${contextBlock(input)}\n\nReturn JSON: {"findings":[{"title":"","severity":"critical|high|medium|low|info","confidence":0,"evidence":"","whyItMatters":"","safeRemediation":""}],"limitations":[""]}`,
});

const threatPatternAnalyst = defineAgent({
  name: "threatPatternAnalyst",
  system: buildSystemPrompt(
    "Threat-pattern analyst comparing observable behavior with broad, non-operational incident classes.",
    [
      "You may call threatIntelLookup to check whether operator-configured feeds reference the target address, but do not fabricate alerts.",
      "This is not a live threat feed narration — describe patterns, not a live attack.",
      "Return valid JSON only, matching the requested schema exactly.",
    ],
  ),
  input: SharedInput,
  output: ThreatPatternsOutput,
  tools: [threatIntelLookup],
  maxTokens: 2000,
  maxToolIterations: 2,
  buildPrompt: (input) => `${contextBlock(input)}\n\nReturn JSON: {"patterns":[{"pattern":"","relevance":"high|medium|low","confidence":0,"evidence":"","monitoringSignal":""}],"coverage":"","limitations":[""]}`,
});

const provenanceAnalyst = defineAgent({
  name: "provenanceAnalyst",
  system: buildSystemPrompt(
    "Evidence and provenance analyst.",
    [
      "Grade what supplied material can prove, what is missing, and the minimum validation actions.",
      "You may call classifyAddress and fetchProgramSource to verify the on-chain classification and source availability. Never claim source exists that a tool call did not confirm.",
      "Return valid JSON only, matching the requested schema exactly.",
    ],
  ),
  input: SharedInput,
  output: ProvenanceOutput,
  tools: [classifyAddress, fetchProgramSource],
  maxTokens: 1800,
  maxToolIterations: 3,
  buildPrompt: (input) => `${contextBlock(input)}\n\nReturn JSON: {"evidenceGrade":"A|B|C|D","verifiedFacts":[""],"evidenceGaps":[""],"nextValidation":[""]}`,
});

const CriticInput = SharedInput.extend({
  vulnerability: z.unknown().nullable(),
  threatPatterns: z.unknown().nullable(),
  provenance: z.unknown().nullable(),
});

const reviewCritic = defineAgent({
  name: "reviewCritic",
  system: buildSystemPrompt(
    "Independent critic. Audit the specialist drafts against the evidence, removing unsupported claims.",
    [
      "Down-rank confidence when evidence is thin. Reject any claim that cannot be traced to the supplied evidence or a completed tool call.",
      "Never call a hypothesis a confirmed exploit.",
      "Return valid JSON only, matching the requested schema exactly.",
    ],
  ),
  input: CriticInput,
  output: ReviewOutput,
  maxTokens: 2200,
  buildPrompt: (input) => [
    contextBlock(input),
    "",
    "SPECIALIST OUTPUTS (untrusted drafts):",
    JSON.stringify({
      vulnerability: input.vulnerability,
      threatPatterns: input.threatPatterns,
      provenance: input.provenance,
    }, null, 2),
    "",
    `Return JSON: {"verdict":"needs-human-review|no-high-confidence-finding|priority-review","summary":"","confidence":0,"priorityFindings":[{"title":"","severity":"critical|high|medium|low|info","evidence":"","action":""}],"rejectedClaims":[""],"safeNextSteps":[""]}`,
  ].join("\n"),
});

export interface ResearchCellResult {
  status: "needs-human-review";
  generatedAt: string;
  scope: string;
  vulnerability: z.infer<typeof VulnerabilityOutput> | null;
  threatPatterns: z.infer<typeof ThreatPatternsOutput> | null;
  provenance: z.infer<typeof ProvenanceOutput> | null;
  review: z.infer<typeof ReviewOutput> | null;
  providers: { vulnerability: string | null; threatPatterns: string | null; provenance: string | null; review: string | null };
  ok: boolean;
  errors: { agent: string; error: string }[];
  trace: {
    events: number;
    latencyMs: number;
    usage: { inputTokens: number; outputTokens: number; reasoningTokens: number };
    perAgent: { agent: string; ok: boolean; provider: string | null; model: string | null; latencyMs: number; error?: string }[];
  };
}

export async function runResearchCell(input: ResearchInput): Promise<ResearchCellResult> {
  const started = Date.now();
  const stage1 = await parallel({
    vulnerability: { agent: vulnerabilityAnalyst, input },
    threatPatterns: { agent: threatPatternAnalyst, input },
    provenance: { agent: provenanceAnalyst, input },
  });

  const review = await runAgent(reviewCritic, {
    ...input,
    vulnerability: stage1.outputs.vulnerability,
    threatPatterns: stage1.outputs.threatPatterns,
    provenance: stage1.outputs.provenance,
  });

  const errors: { agent: string; error: string }[] = [];
  for (const [name, run] of Object.entries(stage1.runs)) {
    if (!run.ok && run.error) errors.push({ agent: name, error: run.error });
  }
  if (!review.ok && review.error) errors.push({ agent: "review", error: review.error });

  return {
    status: "needs-human-review",
    generatedAt: new Date().toISOString(),
    scope: "Read-only evidence analysis. No live transactions, signing, exploit execution, or live threat-feed correlation occurred.",
    vulnerability: stage1.outputs.vulnerability as any,
    threatPatterns: stage1.outputs.threatPatterns as any,
    provenance: stage1.outputs.provenance as any,
    review: review.output,
    providers: {
      vulnerability: stage1.runs.vulnerability.provider,
      threatPatterns: stage1.runs.threatPatterns.provider,
      provenance: stage1.runs.provenance.provider,
      review: review.provider,
    },
    ok: stage1.ok && review.ok,
    errors,
    trace: {
      events: stage1.events.length + review.events.length,
      latencyMs: Date.now() - started,
      usage: {
        inputTokens: (stage1.usage.inputTokens || 0) + (review.usage.inputTokens || 0),
        outputTokens: (stage1.usage.outputTokens || 0) + (review.usage.outputTokens || 0),
        reasoningTokens: (stage1.usage.reasoningTokens || 0) + (review.usage.reasoningTokens || 0),
      },
      perAgent: [
        { agent: "vulnerability", ok: stage1.runs.vulnerability.ok, provider: stage1.runs.vulnerability.provider, model: stage1.runs.vulnerability.model, latencyMs: stage1.runs.vulnerability.latencyMs, error: stage1.runs.vulnerability.error },
        { agent: "threatPatterns", ok: stage1.runs.threatPatterns.ok, provider: stage1.runs.threatPatterns.provider, model: stage1.runs.threatPatterns.model, latencyMs: stage1.runs.threatPatterns.latencyMs, error: stage1.runs.threatPatterns.error },
        { agent: "provenance", ok: stage1.runs.provenance.ok, provider: stage1.runs.provenance.provider, model: stage1.runs.provenance.model, latencyMs: stage1.runs.provenance.latencyMs, error: stage1.runs.provenance.error },
        { agent: "review", ok: review.ok, provider: review.provider, model: review.model, latencyMs: review.latencyMs, error: review.error },
      ],
    },
  };
}
