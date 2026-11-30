const NEAR_RPCS: Record<string, string[]> = {
  "near:mainnet": ["https://rpc.mainnet.fastnear.com", "https://rpc.mainnet.near.org"],
  "near:testnet": ["https://rpc.testnet.fastnear.com", "https://rpc.testnet.near.org"],
};

/** NEAR RPC endpoints for a network, preferring the server-side override. */
export function nearRpcUrls(chain: string): string[] {
  const network = chain === "near:testnet" ? "near:testnet" : "near:mainnet";
  const override = network === "near:testnet" ? process.env.NEAR_TESTNET_RPC_URL : process.env.NEAR_MAINNET_RPC_URL;
  return override ? [override, ...NEAR_RPCS[network]] : NEAR_RPCS[network];
}

/**
 * NEAR `query` with endpoint fallback. Resolves to the result, or null when the node
 * answers with a query error (e.g. unknown account, no code, unknown key). Throws only
 * when every endpoint is unreachable, so callers can tell "absent" from "unknown".
 */
export async function nearQuery(urls: string | string[], params: Record<string, unknown>): Promise<any> {
  let lastError: unknown;
  for (const url of Array.isArray(urls) ? urls : [urls]) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { finality: "final", ...params } }),
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error(`NEAR RPC returned HTTP ${response.status}.`);
      const data = await response.json();
      if (data?.error) {
        if (data.error.name === "HANDLER_ERROR") return null;
        throw new Error(data.error.cause?.name || data.error.message || "NEAR RPC error");
      }
      if (data?.result?.error) return null;
      return data?.result;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("NEAR RPC unreachable.");
}
