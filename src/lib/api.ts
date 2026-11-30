import { chatJson, chatText, type AiCallOptions } from "@/ai/aiClient";
import { getAdapterForChain } from "@/adapters/registry";
import type { DiscoveryReport, RelatedProgram } from "@/adapters/types";
import { postJson } from "@/lib/authFetch";

export async function callAI(prompt: string, maxTokens = 3000, useWebSearch = false, opts?: AiCallOptions) {
  return chatJson(prompt, maxTokens, useWebSearch, opts);
}

export async function callAIText(prompt: string, maxTokens = 2000, useWebSearch = false, opts?: AiCallOptions) {
  return chatText(prompt, maxTokens, useWebSearch, opts);
}

export async function runDeepResearch(input: Record<string, unknown>) {
  return postJson("/api/research", input, "Deep research is temporarily unavailable.");
}

export async function runHypothesisEngine(input: Record<string, unknown>) {
  return postJson("/api/hypothesis", input, "Hypothesis engine is temporarily unavailable.");
}

export async function runForkSimulation(input: Record<string, unknown>) {
  return postJson("/api/simulation/run", input, "Fork simulation is temporarily unavailable.");
}

export async function getForkSimStatus(): Promise<{ configured: boolean; scope?: string; disclaimer?: string }> {
  const res = await fetch("/api/simulation/run", { method: "GET" });
  const data = await res.json().catch(() => ({}));
  return { configured: Boolean(data?.configured), scope: data?.scope, disclaimer: data?.disclaimer };
}

/**
 * Unified program-source fetch across every ecosystem. Dispatches to the
 * adapter registered for the given chain id.
 */
export async function getContractSource(address: string, chainId: string | number = "1") {
  const cid = String(chainId);
  const adapter = getAdapterForChain(cid);
  if (!adapter) {
    return { ok: false, name: "", source: "", compiler: "", proxy: false, impl: null };
  }
  const art = await adapter.fetchProgram(address, cid);
  return {
    ok: art.ok,
    name: art.name,
    source: art.source,
    compiler: art.compiler,
    proxy: art.proxy,
    impl: art.impl,
    unavailableReason: art.unavailableReason,
    abi: art.abi ?? null,
    ecosystem: adapter.ecosystem.id,
  };
}

/** Single-chain related programs (RelatedProgram rows). */
export async function getWalletContracts(wallet: string, chainId: string | number = "1"): Promise<RelatedProgram[]> {
  const cid = String(chainId);
  const adapter = getAdapterForChain(cid);
  if (!adapter) return [];
  return adapter.listRelatedPrograms(wallet, cid);
}

export interface DiscoverWalletOptions {
  chainIds?: string[];
  includeInteracted?: boolean;
  includeOwned?: boolean;
  includeFactory?: boolean;
  /** Recursion depth for proxy/owned follow-ups (0–2, default 1). */
  maxDepth?: number;
  refresh?: boolean;
}

/** Multi-chain wallet intelligence + contract relationship map. */
export async function discoverWallet(address: string, opts: DiscoverWalletOptions = {}): Promise<DiscoveryReport> {
  return postJson(
    "/api/discover",
    {
      address,
      chainIds: opts.chainIds,
      includeInteracted: opts.includeInteracted !== false,
      includeOwned: opts.includeOwned !== false,
      includeFactory: opts.includeFactory !== false,
      maxDepth: opts.maxDepth,
      refresh: opts.refresh === true,
    },
    "Contract discovery is temporarily unavailable.",
  ) as Promise<DiscoveryReport>;
}
