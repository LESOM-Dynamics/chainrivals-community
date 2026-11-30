import { z, type ZodTypeAny } from "zod";
import type {
  AgentDefinition,
  AgentRun,
  AssistantMessage,
  ChatMessage,
  RunContext,
  ToolCall,
  ToolDefinition,
  TraceEvent,
} from "./types";
import { callProvider, type RouterCallOptions } from "./provider";
import { createTracer, persistRun, type PersistOptions } from "./trace";
import { BASE_GUARDRAILS } from "./guardrails";

const DEFAULT_MAX_TOKENS = 3000;
const DEFAULT_MAX_TOOL_ITERATIONS = 6;

function looselyParseJson(text: string): unknown {
  const cleaned = text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
  try { return JSON.parse(cleaned); } catch { /* try fenced fallback */ }
  const match = cleaned.match(/[\[{][\s\S]*[\]}]/);
  if (!match) return null;
  try { return JSON.parse(match[0]); } catch { return null; }
}

function randomId(): string {
  return `run_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}

export function defineAgent<Input extends ZodTypeAny, Output extends ZodTypeAny>(
  def: AgentDefinition<Input, Output>,
): AgentDefinition<Input, Output> {
  return def;
}

export interface RunAgentOptions {
  ctx?: Partial<RunContext>;
  persist?: PersistOptions | false;
}

export async function runAgent<Input extends ZodTypeAny, Output extends ZodTypeAny>(
  agent: AgentDefinition<Input, Output>,
  input: z.infer<Input>,
  options: RunAgentOptions = {},
): Promise<AgentRun<z.infer<Output>>> {
  const parsed = agent.input.safeParse(input);
  if (!parsed.success) {
    const message = `Invalid agent input: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`;
    return { agent: agent.name, ok: false, output: null, provider: null, model: null, usage: {}, events: [], latencyMs: 0, error: message };
  }
  const validatedInput = parsed.data;

  const tracer = createTracer();
  const runId = options.ctx?.runId || randomId();
  const ctx: RunContext = {
    runId,
    parentAgent: options.ctx?.parentAgent,
    requestId: options.ctx?.requestId,
    userId: options.ctx?.userId,
    emit: tracer.emit,
    now: tracer.now,
  };

  const startedAt = Date.now();
  const runStart: TraceEvent = { kind: "run_start", agent: agent.name, input: validatedInput, ts: ctx.now() };
  ctx.emit(runStart);

  const tools = agent.tools ?? [];
  const toolByName = new Map(tools.map((tool) => [tool.name, tool] as [string, ToolDefinition]));
  const system = agent.system.includes(BASE_GUARDRAILS) ? agent.system : `${BASE_GUARDRAILS}\n\n${agent.system}`;
  const messages: ChatMessage[] = [{ role: "user", text: agent.buildPrompt(validatedInput) }];

  const totalUsage = { inputTokens: 0, outputTokens: 0, reasoningTokens: 0 };
  let providerUsed: AgentRun["provider"] = null;
  let modelUsed: string | null = null;
  const maxTokens = agent.maxTokens ?? DEFAULT_MAX_TOKENS;
  const maxIterations = agent.maxToolIterations ?? DEFAULT_MAX_TOOL_ITERATIONS;
  const wantsJson = agent.responseFormat !== "text";

  let lastAssistant: AssistantMessage | null = null;

  for (let iteration = 0; iteration <= maxIterations; iteration++) {
    const callOptions: RouterCallOptions = {
      system,
      messages,
      tools: tools.map((tool) => ({ name: tool.name, description: tool.description, jsonSchema: tool.jsonSchema })),
      maxTokens,
      json: wantsJson,
      preferredProviders: agent.preferredProviders,
      onAttempt: (provider) => ctx.emit({ kind: "provider_attempt", agent: agent.name, provider, ts: ctx.now() }),
      onError: (provider, error) => ctx.emit({ kind: "provider_error", agent: agent.name, provider, error, ts: ctx.now() }),
    };

    let response;
    try {
      response = await callProvider(callOptions);
    } catch (error: any) {
      const message = error?.message || "provider call failed";
      ctx.emit({ kind: "run_end", agent: agent.name, ok: false, error: message, latencyMs: Date.now() - startedAt, ts: ctx.now() });
      const run: AgentRun<z.infer<Output>> = { agent: agent.name, ok: false, output: null, provider: providerUsed, model: modelUsed, usage: totalUsage, events: tracer.events, latencyMs: Date.now() - startedAt, error: message };
      if (options.persist !== false) await persistRun(run, validatedInput, options.persist);
      return run;
    }

    providerUsed = response.provider;
    modelUsed = response.model;
    totalUsage.inputTokens += response.usage.inputTokens || 0;
    totalUsage.outputTokens += response.usage.outputTokens || 0;
    totalUsage.reasoningTokens += response.usage.reasoningTokens || 0;

    ctx.emit({
      kind: "assistant_message",
      agent: agent.name,
      provider: response.provider,
      model: response.model,
      toolCalls: response.message.toolCalls.length,
      usage: response.usage,
      latencyMs: response.latencyMs,
      ts: ctx.now(),
    });

    lastAssistant = response.message;
    messages.push(response.message);

    if (response.finishReason !== "tool_calls" || response.message.toolCalls.length === 0) break;

    if (iteration === maxIterations) {
      const message = `Agent ${agent.name} exceeded tool-call iteration budget (${maxIterations}).`;
      ctx.emit({ kind: "run_end", agent: agent.name, ok: false, provider: providerUsed, error: message, latencyMs: Date.now() - startedAt, ts: ctx.now() });
      const run: AgentRun<z.infer<Output>> = { agent: agent.name, ok: false, output: null, provider: providerUsed, model: modelUsed, usage: totalUsage, events: tracer.events, latencyMs: Date.now() - startedAt, error: message };
      if (options.persist !== false) await persistRun(run, validatedInput, options.persist);
      return run;
    }

    await runToolCalls(agent.name, response.message.toolCalls, toolByName, messages, ctx);
  }

  const text = lastAssistant?.text || "";
  let outputCandidate: unknown = text;
  if (wantsJson) {
    const parsedJson = looselyParseJson(text);
    if (parsedJson === null) {
      const message = `Agent ${agent.name} did not return valid JSON.`;
      ctx.emit({ kind: "run_end", agent: agent.name, ok: false, provider: providerUsed, error: message, latencyMs: Date.now() - startedAt, ts: ctx.now() });
      const run: AgentRun<z.infer<Output>> = { agent: agent.name, ok: false, output: null, provider: providerUsed, model: modelUsed, usage: totalUsage, events: tracer.events, latencyMs: Date.now() - startedAt, error: message };
      if (options.persist !== false) await persistRun(run, validatedInput, options.persist);
      return run;
    }
    outputCandidate = parsedJson;
  }

  const outputResult = agent.output.safeParse(outputCandidate);
  if (!outputResult.success) {
    const message = `Agent ${agent.name} output failed schema: ${outputResult.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`;
    ctx.emit({ kind: "run_end", agent: agent.name, ok: false, provider: providerUsed, error: message, latencyMs: Date.now() - startedAt, ts: ctx.now() });
    const run: AgentRun<z.infer<Output>> = { agent: agent.name, ok: false, output: null, provider: providerUsed, model: modelUsed, usage: totalUsage, events: tracer.events, latencyMs: Date.now() - startedAt, error: message };
    if (options.persist !== false) await persistRun(run, validatedInput, options.persist);
    return run;
  }

  const latencyMs = Date.now() - startedAt;
  ctx.emit({ kind: "run_end", agent: agent.name, ok: true, provider: providerUsed || undefined, latencyMs, ts: ctx.now() });
  const run: AgentRun<z.infer<Output>> = { agent: agent.name, ok: true, output: outputResult.data, provider: providerUsed, model: modelUsed, usage: totalUsage, events: tracer.events, latencyMs };
  if (options.persist !== false) await persistRun(run, validatedInput, options.persist);
  return run;
}

async function runToolCalls(
  agentName: string,
  toolCalls: ToolCall[],
  toolByName: Map<string, ToolDefinition>,
  messages: ChatMessage[],
  ctx: RunContext,
): Promise<void> {
  await Promise.all(
    toolCalls.map(async (call) => {
      ctx.emit({ kind: "tool_call", agent: agentName, tool: call.name, args: call.args, ts: ctx.now() });
      const tool = toolByName.get(call.name);
      const started = Date.now();
      if (!tool) {
        const message = `Unknown tool: ${call.name}`;
        ctx.emit({ kind: "tool_error", agent: agentName, tool: call.name, error: message, ts: ctx.now() });
        messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: JSON.stringify({ error: message }), isError: true });
        return;
      }
      const argsResult = tool.input.safeParse(call.args);
      if (!argsResult.success) {
        const message = `Invalid arguments for ${call.name}: ${argsResult.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`;
        ctx.emit({ kind: "tool_error", agent: agentName, tool: call.name, error: message, ts: ctx.now() });
        messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: JSON.stringify({ error: message }), isError: true });
        return;
      }
      try {
        const result = await tool.handler(argsResult.data, ctx);
        ctx.emit({ kind: "tool_result", agent: agentName, tool: call.name, ok: true, latencyMs: Date.now() - started, ts: ctx.now() });
        messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: JSON.stringify(result ?? null) });
      } catch (error: any) {
        const message = error?.message || "tool call failed";
        ctx.emit({ kind: "tool_error", agent: agentName, tool: call.name, error: message, ts: ctx.now() });
        messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: JSON.stringify({ error: message }), isError: true });
      }
    }),
  );
}
