import type { z, ZodTypeAny } from "zod";

export type AiProviderName = "openai" | "claude" | "gemini" | "openrouter";

export type MessageRole = "system" | "user" | "assistant" | "tool";

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface ToolResult {
  id: string;
  name: string;
  content: string;
  isError?: boolean;
}

export interface AssistantMessage {
  role: "assistant";
  text: string;
  toolCalls: ToolCall[];
}

export interface UserMessage {
  role: "user";
  text: string;
}

export interface ToolResponseMessage {
  role: "tool";
  toolCallId: string;
  name: string;
  content: string;
  isError?: boolean;
}

export type ChatMessage = UserMessage | AssistantMessage | ToolResponseMessage;

export interface ProviderUsage {
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  costUsd?: number;
}

export interface ProviderResponse {
  provider: AiProviderName;
  model: string;
  message: AssistantMessage;
  usage: ProviderUsage;
  finishReason: "stop" | "tool_calls" | "length" | "error";
  latencyMs: number;
}

export interface ProviderCallOptions {
  system: string;
  messages: ChatMessage[];
  tools?: ToolDefinitionForModel[];
  maxTokens: number;
  json?: boolean;
  temperature?: number;
}

export interface ToolDefinitionForModel {
  name: string;
  description: string;
  jsonSchema: Record<string, unknown>;
}

export interface ToolDefinition<Input extends ZodTypeAny = ZodTypeAny, Output = unknown> {
  name: string;
  description: string;
  input: Input;
  jsonSchema: Record<string, unknown>;
  handler: (args: z.infer<Input>, ctx: RunContext) => Promise<Output>;
}

export interface AgentDefinition<Input extends ZodTypeAny, Output extends ZodTypeAny> {
  name: string;
  system: string;
  tools?: ToolDefinition[];
  input: Input;
  output: Output;
  buildPrompt: (input: z.infer<Input>) => string;
  maxTokens?: number;
  maxToolIterations?: number;
  responseFormat?: "json" | "text";
  preferredProviders?: AiProviderName[];
}

export type TraceEvent =
  | { kind: "run_start"; agent: string; input: unknown; ts: string }
  | { kind: "provider_attempt"; agent: string; provider: AiProviderName; ts: string }
  | { kind: "provider_error"; agent: string; provider: AiProviderName; error: string; ts: string }
  | { kind: "assistant_message"; agent: string; provider: AiProviderName; model: string; toolCalls: number; usage: ProviderUsage; latencyMs: number; ts: string }
  | { kind: "tool_call"; agent: string; tool: string; args: unknown; ts: string }
  | { kind: "tool_result"; agent: string; tool: string; ok: boolean; latencyMs: number; ts: string }
  | { kind: "tool_error"; agent: string; tool: string; error: string; ts: string }
  | { kind: "run_end"; agent: string; ok: boolean; provider?: AiProviderName; error?: string; latencyMs: number; ts: string };

export interface AgentRun<Output = unknown> {
  agent: string;
  ok: boolean;
  output: Output | null;
  provider: AiProviderName | null;
  model: string | null;
  usage: ProviderUsage;
  events: TraceEvent[];
  latencyMs: number;
  error?: string;
}

export interface RunContext {
  runId: string;
  parentAgent?: string;
  emit: (event: TraceEvent) => void;
  now: () => string;
  requestId?: string;
  userId?: string;
}
