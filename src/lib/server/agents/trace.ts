import type { AgentRun, TraceEvent } from "./types";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";

const LOG_PREFIX = "[agents]";

export function createTracer() {
  const events: TraceEvent[] = [];
  return {
    events,
    emit(event: TraceEvent) {
      events.push(event);
      if (process.env.AGENT_TRACE_CONSOLE !== "off") {
        // Compact console line — full detail lives in `events`.
        const detail = summarize(event);
        console.log(`${LOG_PREFIX} ${event.kind} ${event.agent}${detail ? " " + detail : ""}`);
      }
    },
    now: () => new Date().toISOString(),
  };
}

function summarize(event: TraceEvent): string {
  switch (event.kind) {
    case "provider_attempt": return `provider=${event.provider}`;
    case "provider_error": return `provider=${event.provider} error=${event.error}`;
    case "assistant_message": return `provider=${event.provider} model=${event.model} tools=${event.toolCalls} in=${event.usage.inputTokens || "?"} out=${event.usage.outputTokens || "?"} ${event.latencyMs}ms`;
    case "tool_call": return `tool=${event.tool}`;
    case "tool_result": return `tool=${event.tool} ok=${event.ok} ${event.latencyMs}ms`;
    case "tool_error": return `tool=${event.tool} error=${event.error}`;
    case "run_end": return `ok=${event.ok} provider=${event.provider ?? "-"} ${event.latencyMs}ms${event.error ? " error=" + event.error : ""}`;
    default: return "";
  }
}

export interface PersistOptions {
  userId?: string;
  requestId?: string;
  parentRunId?: string;
}

/**
 * Persist a completed agent run to Supabase. Silently no-ops when Supabase is
 * not configured with a service-role key. Never throws — a persistence failure
 * must not fail the request.
 */
export async function persistRun(run: AgentRun, input: unknown, opts: PersistOptions = {}): Promise<string | null> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return null;
  try {
    const { data, error } = await supabase
      .from("agent_runs")
      .insert({
        agent: run.agent,
        ok: run.ok,
        provider: run.provider,
        model: run.model,
        input_tokens: run.usage.inputTokens ?? null,
        output_tokens: run.usage.outputTokens ?? null,
        reasoning_tokens: run.usage.reasoningTokens ?? null,
        latency_ms: run.latencyMs,
        error: run.error ?? null,
        input: safeJson(input),
        output: safeJson(run.output),
        events: run.events,
        user_id: opts.userId ?? null,
        request_id: opts.requestId ?? null,
        parent_run_id: opts.parentRunId ?? null,
      })
      .select("id")
      .single();
    if (error) {
      console.warn(`${LOG_PREFIX} persistRun failed: ${error.message}`);
      return null;
    }
    return data?.id ?? null;
  } catch (error: any) {
    console.warn(`${LOG_PREFIX} persistRun threw: ${error?.message || error}`);
    return null;
  }
}

function safeJson<T>(value: T): T | null {
  try {
    JSON.stringify(value);
    return value;
  } catch {
    return null;
  }
}
