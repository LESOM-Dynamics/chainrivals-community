import type {
  AiProviderName,
  AssistantMessage,
  ChatMessage,
  ProviderCallOptions,
  ProviderResponse,
  ProviderUsage,
  ToolCall,
  ToolDefinitionForModel,
} from "./types";

const DEFAULT_TIMEOUT_MS = 60_000;
const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

function withTimeout(ms = DEFAULT_TIMEOUT_MS): AbortSignal {
  return AbortSignal.timeout(ms);
}

async function fetchJson(url: string, init: RequestInit & { retry?: boolean }): Promise<{ status: number; ok: boolean; data: any }> {
  const attempts = init.retry ? 2 : 1;
  let last: { status: number; ok: boolean; data: any } | null = null;
  for (let i = 0; i < attempts; i++) {
    const response = await fetch(url, init);
    const raw = await response.text();
    let data: any = null;
    try { data = raw ? JSON.parse(raw) : null; } catch { data = { _raw: raw }; }
    last = { status: response.status, ok: response.ok, data };
    if (response.ok || !RETRYABLE_STATUS.has(response.status)) return last;
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, 400 * (i + 1)));
  }
  return last as { status: number; ok: boolean; data: any };
}

function configuredOrder(preferred?: AiProviderName[]): AiProviderName[] {
  const allowed: AiProviderName[] = ["openai", "claude", "gemini", "openrouter"];
  const envOrder = (process.env.AI_FALLBACK_ORDER || allowed.join(","))
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item): item is AiProviderName => allowed.includes(item as AiProviderName));
  const merged = [...(preferred || []), ...envOrder, ...allowed];
  return [...new Set(merged)];
}

function keyForProvider(provider: AiProviderName): string | undefined {
  switch (provider) {
    case "openai": return process.env.OPENAI_API_KEY;
    case "claude": return process.env.ANTHROPIC_API_KEY;
    case "gemini": return process.env.GEMINI_API_KEY;
    case "openrouter": return process.env.OPENROUTER_API_KEY;
  }
}

function modelForProvider(provider: AiProviderName): string {
  switch (provider) {
    case "openai": return process.env.OPENAI_MODEL || "gpt-5.6-terra";
    case "claude": return process.env.CLAUDE_MODEL || "claude-sonnet-4-20250514";
    case "gemini": return process.env.GEMINI_MODEL || "gemini-2.5-flash";
    case "openrouter": return process.env.OPENROUTER_MODEL || "openai/gpt-4.1-mini";
  }
}

// ------------------------- OpenAI Responses API -------------------------

function openaiInputFromMessages(system: string, messages: ChatMessage[]) {
  const input: any[] = [{ role: "developer", content: [{ type: "input_text", text: system }] }];
  for (const msg of messages) {
    if (msg.role === "user") {
      input.push({ role: "user", content: [{ type: "input_text", text: msg.text }] });
    } else if (msg.role === "assistant") {
      if (msg.text) input.push({ role: "assistant", content: [{ type: "output_text", text: msg.text }] });
      for (const call of msg.toolCalls) {
        input.push({ type: "function_call", call_id: call.id, name: call.name, arguments: JSON.stringify(call.args) });
      }
    } else if (msg.role === "tool") {
      input.push({ type: "function_call_output", call_id: msg.toolCallId, output: msg.content });
    }
  }
  return input;
}

function openaiParseResponse(data: any, model: string, latencyMs: number): ProviderResponse {
  const items: any[] = data.output || [];
  let text = "";
  const toolCalls: ToolCall[] = [];
  for (const item of items) {
    if (item.type === "message" && Array.isArray(item.content)) {
      for (const part of item.content) {
        if (part.type === "output_text" && typeof part.text === "string") text += part.text;
      }
    } else if (item.type === "function_call") {
      let args: Record<string, unknown> = {};
      try { args = item.arguments ? JSON.parse(item.arguments) : {}; } catch { args = { _raw: item.arguments }; }
      toolCalls.push({ id: item.call_id || item.id || `call_${toolCalls.length}`, name: item.name, args });
    }
  }
  if (!text && data.output_text) text = data.output_text;
  const usage: ProviderUsage = {
    inputTokens: data.usage?.input_tokens,
    outputTokens: data.usage?.output_tokens,
    reasoningTokens: data.usage?.output_tokens_details?.reasoning_tokens,
  };
  return {
    provider: "openai",
    model,
    message: { role: "assistant", text, toolCalls },
    usage,
    finishReason: toolCalls.length ? "tool_calls" : "stop",
    latencyMs,
  };
}

async function callOpenAI(opts: ProviderCallOptions): Promise<ProviderResponse> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error("OPENAI_API_KEY is not configured");
  const model = modelForProvider("openai");
  const body: any = {
    model,
    reasoning: { effort: "medium" },
    max_output_tokens: opts.maxTokens,
    input: openaiInputFromMessages(opts.system, opts.messages),
  };
  if (opts.tools?.length) {
    body.tools = opts.tools.map((tool) => ({ type: "function", name: tool.name, description: tool.description, parameters: tool.jsonSchema }));
  }
  if (opts.json && !opts.tools?.length) body.text = { format: { type: "json_object" } };
  const started = Date.now();
  const { ok, status, data } = await fetchJson("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: withTimeout(),
    retry: true,
  });
  if (!ok) throw new Error(`OpenAI ${status}: ${data?.error?.message || "request failed"}`);
  return openaiParseResponse(data, model, Date.now() - started);
}

// ------------------------- Anthropic Messages -------------------------

function claudeMessagesFromChat(messages: ChatMessage[]): any[] {
  const out: any[] = [];
  for (const msg of messages) {
    if (msg.role === "user") {
      out.push({ role: "user", content: [{ type: "text", text: msg.text }] });
    } else if (msg.role === "assistant") {
      const blocks: any[] = [];
      if (msg.text) blocks.push({ type: "text", text: msg.text });
      for (const call of msg.toolCalls) blocks.push({ type: "tool_use", id: call.id, name: call.name, input: call.args });
      out.push({ role: "assistant", content: blocks });
    } else if (msg.role === "tool") {
      out.push({ role: "user", content: [{ type: "tool_result", tool_use_id: msg.toolCallId, content: msg.content, is_error: msg.isError || false }] });
    }
  }
  return out;
}

async function callClaude(opts: ProviderCallOptions): Promise<ProviderResponse> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("ANTHROPIC_API_KEY is not configured");
  const model = modelForProvider("claude");
  const body: any = {
    model,
    max_tokens: opts.maxTokens,
    system: opts.system,
    messages: claudeMessagesFromChat(opts.messages),
  };
  if (opts.tools?.length) {
    body.tools = opts.tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.jsonSchema }));
  }
  const started = Date.now();
  const { ok, status, data } = await fetchJson("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: JSON.stringify(body),
    signal: withTimeout(),
    retry: true,
  });
  if (!ok) throw new Error(`Claude ${status}: ${data?.error?.message || "request failed"}`);
  let text = "";
  const toolCalls: ToolCall[] = [];
  for (const part of data.content || []) {
    if (part.type === "text") text += part.text || "";
    else if (part.type === "tool_use") toolCalls.push({ id: part.id, name: part.name, args: part.input || {} });
  }
  const finish = data.stop_reason === "tool_use" || toolCalls.length ? "tool_calls" : "stop";
  return {
    provider: "claude",
    model,
    message: { role: "assistant", text, toolCalls },
    usage: { inputTokens: data.usage?.input_tokens, outputTokens: data.usage?.output_tokens },
    finishReason: finish,
    latencyMs: Date.now() - started,
  };
}

// ------------------------- Google Gemini -------------------------

function geminiContentsFromChat(messages: ChatMessage[]): any[] {
  const out: any[] = [];
  for (const msg of messages) {
    if (msg.role === "user") {
      out.push({ role: "user", parts: [{ text: msg.text }] });
    } else if (msg.role === "assistant") {
      const parts: any[] = [];
      if (msg.text) parts.push({ text: msg.text });
      for (const call of msg.toolCalls) parts.push({ functionCall: { name: call.name, args: call.args } });
      out.push({ role: "model", parts });
    } else if (msg.role === "tool") {
      let response: any;
      try { response = JSON.parse(msg.content); } catch { response = { result: msg.content }; }
      out.push({ role: "user", parts: [{ functionResponse: { name: msg.name, response } }] });
    }
  }
  return out;
}

async function callGemini(opts: ProviderCallOptions): Promise<ProviderResponse> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not configured");
  const model = modelForProvider("gemini");
  const body: any = {
    systemInstruction: { parts: [{ text: opts.system }] },
    contents: geminiContentsFromChat(opts.messages),
    generationConfig: {
      maxOutputTokens: opts.maxTokens,
      ...(opts.json && !opts.tools?.length ? { responseMimeType: "application/json" } : {}),
    },
  };
  if (opts.tools?.length) {
    body.tools = [{ functionDeclarations: opts.tools.map((tool) => ({ name: tool.name, description: tool.description, parameters: tool.jsonSchema })) }];
  }
  const started = Date.now();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
  const { ok, status, data } = await fetchJson(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: withTimeout(),
    retry: true,
  });
  if (!ok) throw new Error(`Gemini ${status}: ${data?.error?.message || "request failed"}`);
  const parts = data.candidates?.[0]?.content?.parts || [];
  let text = "";
  const toolCalls: ToolCall[] = [];
  let callIndex = 0;
  for (const part of parts) {
    if (typeof part.text === "string") text += part.text;
    else if (part.functionCall) toolCalls.push({ id: `gemini_${callIndex++}_${part.functionCall.name}`, name: part.functionCall.name, args: part.functionCall.args || {} });
  }
  return {
    provider: "gemini",
    model,
    message: { role: "assistant", text, toolCalls },
    usage: { inputTokens: data.usageMetadata?.promptTokenCount, outputTokens: data.usageMetadata?.candidatesTokenCount },
    finishReason: toolCalls.length ? "tool_calls" : "stop",
    latencyMs: Date.now() - started,
  };
}

// ------------------------- OpenRouter (OpenAI compat) -------------------------

function openrouterMessagesFromChat(system: string, messages: ChatMessage[]): any[] {
  const out: any[] = [{ role: "system", content: system }];
  for (const msg of messages) {
    if (msg.role === "user") out.push({ role: "user", content: msg.text });
    else if (msg.role === "assistant") {
      const entry: any = { role: "assistant", content: msg.text || null };
      if (msg.toolCalls.length) entry.tool_calls = msg.toolCalls.map((call) => ({ id: call.id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.args) } }));
      out.push(entry);
    } else if (msg.role === "tool") {
      out.push({ role: "tool", tool_call_id: msg.toolCallId, name: msg.name, content: msg.content });
    }
  }
  return out;
}

async function callOpenRouter(opts: ProviderCallOptions): Promise<ProviderResponse> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("OPENROUTER_API_KEY is not configured");
  const model = modelForProvider("openrouter");
  const body: any = {
    model,
    max_tokens: opts.maxTokens,
    messages: openrouterMessagesFromChat(opts.system, opts.messages),
  };
  if (opts.tools?.length) {
    body.tools = opts.tools.map((tool) => ({ type: "function", function: { name: tool.name, description: tool.description, parameters: tool.jsonSchema } }));
  } else if (opts.json) {
    body.response_format = { type: "json_object" };
  }
  const started = Date.now();
  const { ok, status, data } = await fetchJson("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, "HTTP-Referer": process.env.APP_URL || "http://localhost:8080", "X-Title": "ChainRivals" },
    body: JSON.stringify(body),
    signal: withTimeout(),
    retry: true,
  });
  if (!ok) throw new Error(`OpenRouter ${status}: ${data?.error?.message || "request failed"}`);
  const choice = data.choices?.[0]?.message;
  const text: string = choice?.content || "";
  const toolCalls: ToolCall[] = (choice?.tool_calls || []).map((call: any) => {
    let args: Record<string, unknown> = {};
    try { args = call.function?.arguments ? JSON.parse(call.function.arguments) : {}; } catch { args = { _raw: call.function?.arguments }; }
    return { id: call.id, name: call.function?.name, args };
  });
  return {
    provider: "openrouter",
    model,
    message: { role: "assistant", text, toolCalls },
    usage: { inputTokens: data.usage?.prompt_tokens, outputTokens: data.usage?.completion_tokens },
    finishReason: toolCalls.length ? "tool_calls" : "stop",
    latencyMs: Date.now() - started,
  };
}

// ------------------------- Router -------------------------

const dispatch: Record<AiProviderName, (opts: ProviderCallOptions) => Promise<ProviderResponse>> = {
  openai: callOpenAI,
  claude: callClaude,
  gemini: callGemini,
  openrouter: callOpenRouter,
};

export interface RouterCallOptions extends ProviderCallOptions {
  preferredProviders?: AiProviderName[];
  onAttempt?: (provider: AiProviderName) => void;
  onError?: (provider: AiProviderName, error: string) => void;
}

export function providerConfigured(provider: AiProviderName): boolean {
  return Boolean(keyForProvider(provider));
}

export function configuredProviders(): AiProviderName[] {
  return configuredOrder().filter(providerConfigured);
}

export async function callProvider(opts: RouterCallOptions): Promise<ProviderResponse> {
  const order = configuredOrder(opts.preferredProviders).filter(providerConfigured);
  if (order.length === 0) throw new Error("No AI provider is configured. Add OPENAI_API_KEY or a fallback provider key.");
  const failures: string[] = [];
  for (const provider of order) {
    opts.onAttempt?.(provider);
    try {
      const response = await dispatch[provider](opts);
      if (!response.message.text && response.message.toolCalls.length === 0) throw new Error("empty response");
      return response;
    } catch (error: any) {
      const message = error?.message || "unavailable";
      opts.onError?.(provider, message);
      failures.push(`${provider}: ${message}`);
    }
  }
  throw new Error(`All configured AI providers failed (${failures.join("; ")})`);
}

export function toolDefinitionsForModel(tools: { name: string; description: string; jsonSchema: Record<string, unknown> }[]): ToolDefinitionForModel[] {
  return tools.map((tool) => ({ name: tool.name, description: tool.description, jsonSchema: tool.jsonSchema }));
}

export type { AssistantMessage };
