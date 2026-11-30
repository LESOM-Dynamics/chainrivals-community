import type { EcosystemId } from "@/adapters/types";
import { postJson } from "@/lib/authFetch";

function parseLoosely(text: string) {
  const clean = text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
  try {
    return JSON.parse(clean);
  } catch {
    const match = clean.match(/[\[{][\s\S]*[\]}]/);
    if (!match) return { _raw: clean };
    try {
      return JSON.parse(match[0]);
    } catch {
      return { _raw: clean };
    }
  }
}

export interface AiCallOptions {
  ecosystem?: EcosystemId;
  rulePack?: string;
  /** Which monthly quota the call counts against; defaults to AI analyses. */
  usageKind?: "scan" | "ai_analysis";
}

async function callProxy(prompt: string, maxTokens: number, responseFormat?: string, opts: AiCallOptions = {}) {
  const data = await postJson(
    "/api/ai",
    { prompt, maxTokens, responseFormat, ecosystem: opts.ecosystem, rulePack: opts.rulePack, usageKind: opts.usageKind },
    "AI analysis request failed",
  );
  return data?.text ?? "";
}

export async function chatJson(prompt: string, maxTokens = 3000, _useWebSearch = false, opts?: AiCallOptions) {
  const text = await callProxy(prompt, maxTokens, "json", opts);
  return parseLoosely(text);
}

export async function chatText(prompt: string, maxTokens = 2000, _useWebSearch = false, opts?: AiCallOptions) {
  return callProxy(prompt, maxTokens, undefined, opts);
}
