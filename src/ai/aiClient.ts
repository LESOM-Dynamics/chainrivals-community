import { postJson } from "@/lib/authFetch";

/**
 * The browser asks the server to run one of ChainRivals' named analyses. The server
 * writes the prompt (src/lib/server/aiTasks.ts); free-form prompts are refused.
 */
export type AiTask =
  | { task: "contract_audit"; input: { address: string; chainId: string; ecosystem: string; name?: string; compiler?: string; proxy?: boolean; source?: string; unavailableReason?: string } }
  | { task: "alert_triage"; input: { type?: string; protocol?: string; chain?: string; severity?: string; message?: string; tx?: string; usdAtRisk?: number } }
  | { task: "exploit_analysis"; input: { protocol?: string; date?: string; type?: string; chain?: string; loss?: number; description?: string; tags?: string[] } };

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

async function runTask(request: AiTask): Promise<string> {
  const data = await postJson("/api/ai", request, "AI analysis request failed");
  return data?.text ?? "";
}

export async function runAiJson(request: AiTask) {
  return parseLoosely(await runTask(request));
}

export async function runAiText(request: AiTask) {
  return runTask(request);
}
