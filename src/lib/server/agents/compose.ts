import type { z, ZodTypeAny } from "zod";
import type { AgentDefinition, AgentRun, ProviderUsage, TraceEvent } from "./types";
import { runAgent, type RunAgentOptions } from "./agent";

function sumUsage(runs: AgentRun<unknown>[]): ProviderUsage {
  return runs.reduce<ProviderUsage>((acc, run) => ({
    inputTokens: (acc.inputTokens || 0) + (run.usage.inputTokens || 0),
    outputTokens: (acc.outputTokens || 0) + (run.usage.outputTokens || 0),
    reasoningTokens: (acc.reasoningTokens || 0) + (run.usage.reasoningTokens || 0),
  }), {});
}

function mergeEvents(runs: AgentRun<unknown>[]): TraceEvent[] {
  return runs.flatMap((run) => run.events);
}

/**
 * Run named sub-agents in parallel. Returns a map of results, each entry
 * carrying its own AgentRun (ok/output/events/latency). The pipeline reports
 * ok = true only when every sub-agent succeeded.
 */
export type ParallelSpec = Record<string, {
  agent: AgentDefinition<ZodTypeAny, ZodTypeAny>;
  input: unknown;
  options?: RunAgentOptions;
}>;

export type ParallelResult<Spec extends ParallelSpec> = {
  ok: boolean;
  runs: { [K in keyof Spec]: AgentRun<unknown> };
  outputs: { [K in keyof Spec]: unknown };
  events: TraceEvent[];
  usage: ProviderUsage;
  latencyMs: number;
};

export async function parallel<Spec extends ParallelSpec>(spec: Spec): Promise<ParallelResult<Spec>> {
  const started = Date.now();
  const keys = Object.keys(spec) as (keyof Spec)[];
  const settled = await Promise.all(keys.map((key) => runAgent(spec[key].agent, spec[key].input, spec[key].options)));
  const runs = keys.reduce((acc, key, i) => ({ ...acc, [key]: settled[i] }), {} as { [K in keyof Spec]: AgentRun<unknown> });
  const outputs = keys.reduce((acc, key, i) => ({ ...acc, [key]: settled[i].output }), {} as { [K in keyof Spec]: unknown });
  return {
    ok: settled.every((run) => run.ok),
    runs,
    outputs,
    events: mergeEvents(settled),
    usage: sumUsage(settled),
    latencyMs: Date.now() - started,
  };
}

/**
 * Run agents sequentially, passing the previous agent's output into a mapper
 * that produces the next input.
 */
export interface SequentialStep<Prev, Next extends ZodTypeAny> {
  agent: AgentDefinition<ZodTypeAny, Next>;
  mapInput: (previous: Prev) => unknown;
  options?: RunAgentOptions;
}

export async function sequential<Initial, Final>(
  initial: Initial,
  steps: SequentialStep<any, ZodTypeAny>[],
): Promise<{ ok: boolean; final: Final | null; runs: AgentRun<unknown>[]; events: TraceEvent[]; usage: ProviderUsage; latencyMs: number }> {
  const started = Date.now();
  const runs: AgentRun<unknown>[] = [];
  let current: unknown = initial;
  for (const step of steps) {
    const input = step.mapInput(current);
    const run = await runAgent(step.agent, input, step.options);
    runs.push(run);
    if (!run.ok) {
      return { ok: false, final: null, runs, events: mergeEvents(runs), usage: sumUsage(runs), latencyMs: Date.now() - started };
    }
    current = run.output;
  }
  return { ok: true, final: current as Final, runs, events: mergeEvents(runs), usage: sumUsage(runs), latencyMs: Date.now() - started };
}

/**
 * Run a critic agent against a target agent's output. The critic's input is
 * always `{ target: <output>, context: <optional additional facts> }`.
 */
export async function critic<CriticOut extends ZodTypeAny>(
  target: AgentRun<unknown>,
  criticAgent: AgentDefinition<ZodTypeAny, CriticOut>,
  extra: unknown = {},
  options?: RunAgentOptions,
): Promise<AgentRun<z.infer<CriticOut>>> {
  return runAgent(criticAgent, { target: target.output, ...(extra as object) }, options);
}
