import {
  createPublicClient,
  http,
  type Hex,
  type Address,
  formatEther,
  getAddress,
} from "viem";
import { CHAINS_BY_ID } from "@/adapters/registry";
import { resolveForkConfig, type ForkConfig } from "./config";
import type { CallResult, ForkBackend, SimulatedCall } from "./types";

const ATTACKER: Address = "0x1111111111111111111111111111111111111111";
const ZERO: Hex = "0x";

export interface ForkSession {
  backend: Exclude<ForkBackend, "none">;
  chainId: string;
  networkId: number;
  attacker: Address;
  getBlockNumber(): Promise<bigint>;
  getBalance(address: Address): Promise<bigint>;
  setBalance(address: Address, wei: bigint): Promise<void>;
  getStorageAt(address: Address, slot: Hex): Promise<Hex>;
  call(tx: SimulatedCall): Promise<CallResult>;
  /** Best-effort multi-tx simulation. Mutating on fork-rpc; read-ish on Tenderly. */
  simulateBundle(txs: SimulatedCall[]): Promise<{ results: CallResult[]; gasUsed: bigint }>;
}

function numericChainId(chainId: string): number {
  const n = Number(chainId);
  if (Number.isFinite(n) && n > 0) return n;
  throw new Error(`Fork simulation requires a numeric EVM chain id, got "${chainId}".`);
}

function assertEvmChain(chainId: string) {
  const chain = CHAINS_BY_ID[chainId];
  if (!chain || chain.ecosystem !== "evm") {
    throw new Error(`Fork simulation is EVM-only. Unsupported chainId: ${chainId}`);
  }
  return chain;
}

async function tenderlySimulate(
  config: NonNullable<ForkConfig["tenderly"]>,
  networkId: number,
  tx: SimulatedCall,
): Promise<CallResult & { blockNumber?: string }> {
  const url = `https://api.tenderly.co/api/v1/account/${config.accountSlug}/project/${config.projectSlug}/simulate`;
  const body = {
    network_id: String(networkId),
    from: tx.from,
    to: tx.to,
    input: tx.data || "0x",
    value: tx.value != null ? `0x${tx.value.toString(16)}` : "0x0",
    gas: tx.gas != null ? Number(tx.gas) : 8_000_000,
    save: false,
    save_if_fails: false,
    simulation_type: "quick",
  };
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Access-Key": config.accessKey,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      success: false,
      returnData: ZERO,
      error: data?.error?.message || data?.error || `Tenderly HTTP ${res.status}`,
    };
  }
  const sim = data?.simulation || data;
  const ok = Boolean(sim?.status ?? data?.transaction?.status);
  return {
    success: ok,
    returnData: (data?.transaction?.transaction_info?.call_trace?.output ||
      sim?.transaction_info?.call_trace?.output ||
      ZERO) as Hex,
    gasUsed: BigInt(sim?.gas_used || data?.transaction?.gas_used || 0),
    error: ok ? undefined : sim?.error_message || data?.transaction?.error_message || "Simulation reverted",
    blockNumber: sim?.block_number != null ? String(sim.block_number) : undefined,
  };
}

export async function openForkSession(chainId: string): Promise<ForkSession> {
  assertEvmChain(chainId);
  const networkId = numericChainId(chainId);
  const config = resolveForkConfig();

  if (config.backend === "tenderly" && config.tenderly) {
    const tenderly = config.tenderly;
    return {
      backend: "tenderly",
      chainId,
      networkId,
      attacker: ATTACKER,
      async getBlockNumber() {
        // Tenderly simulations don't expose a shared block easily; use BigInt(0) sentinel when unknown.
        return BigInt(0);
      },
      async getBalance() {
        return BigInt(0);
      },
      async setBalance() {
        /* Tenderly state overrides applied per-sim when needed */
      },
      async getStorageAt(address, slot) {
        // Use a read-only eth_call via Tenderly against the storage getter is awkward;
        // fall back to inconclusive storage reads when only Tenderly is configured.
        void address;
        void slot;
        return ZERO;
      },
      async call(tx) {
        return tenderlySimulate(tenderly, networkId, tx);
      },
      async simulateBundle(txs) {
        const results: CallResult[] = [];
        let gasUsed = BigInt(0);
        for (const tx of txs) {
          const r = await tenderlySimulate(tenderly, networkId, tx);
          results.push(r);
          gasUsed += r.gasUsed || BigInt(0);
          if (!r.success) break;
        }
        return { results, gasUsed };
      },
    };
  }

  if (config.backend === "fork-rpc" && config.forkRpcUrl) {
    const client = createPublicClient({
      transport: http(config.forkRpcUrl, { timeout: 30_000 }),
    });

    async function rpc(method: string, params: unknown[]): Promise<unknown> {
      const res = await fetch(config.forkRpcUrl!, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error.message || JSON.stringify(data.error));
      return data.result;
    }

    // EVM_FORK_RPC_URL is one fork of one chain; refuse to simulate another chain against it.
    const forkChainId = Number(await rpc("eth_chainId", []));
    if (forkChainId !== networkId) {
      throw new Error(
        `EVM_FORK_RPC_URL is a fork of chain ${forkChainId}, not ${networkId}. Point it at a fork of the selected chain.`,
      );
    }

    return {
      backend: "fork-rpc",
      chainId,
      networkId,
      attacker: ATTACKER,
      async getBlockNumber() {
        return client.getBlockNumber();
      },
      async getBalance(address) {
        return client.getBalance({ address: getAddress(address) });
      },
      async setBalance(address, wei) {
        try {
          await rpc("anvil_setBalance", [address, `0x${wei.toString(16)}`]);
        } catch {
          try {
            await rpc("tenderly_setBalance", [[address], `0x${wei.toString(16)}`]);
          } catch (e: any) {
            throw new Error(`Unable to fund account on fork RPC: ${e?.message || e}`);
          }
        }
      },
      async getStorageAt(address, slot) {
        return (await client.getStorageAt({ address: getAddress(address), slot: slot as Hex })) || ZERO;
      },
      async call(tx) {
        try {
          const returnData = await client.call({
            account: tx.from,
            to: tx.to,
            data: tx.data,
            value: tx.value,
            gas: tx.gas,
          });
          return { success: true, returnData: (returnData.data || ZERO) as Hex };
        } catch (e: any) {
          return {
            success: false,
            returnData: ZERO,
            error: e?.shortMessage || e?.message || "eth_call failed",
          };
        }
      },
      async simulateBundle(txs) {
        const callOne = async (tx: SimulatedCall): Promise<CallResult> => {
          try {
            const returnData = await client.call({
              account: tx.from,
              to: tx.to,
              data: tx.data,
              value: tx.value,
              gas: tx.gas,
            });
            return { success: true, returnData: (returnData.data || ZERO) as Hex };
          } catch (e: any) {
            return {
              success: false,
              returnData: ZERO,
              error: e?.shortMessage || e?.message || "eth_call failed",
            };
          }
        };
        // Prefer eth_sendTransaction on Anvil (stateful). Fall back to sequential eth_call.
        const results: CallResult[] = [];
        let gasUsed = BigInt(0);
        for (const tx of txs) {
          try {
            await rpc("anvil_impersonateAccount", [tx.from]);
            const hash = (await rpc("eth_sendTransaction", [
              {
                from: tx.from,
                to: tx.to,
                data: tx.data || "0x",
                value: tx.value != null ? `0x${tx.value.toString(16)}` : "0x0",
                gas: tx.gas != null ? `0x${tx.gas.toString(16)}` : undefined,
              },
            ])) as Hex;
            const receipt = (await rpc("eth_getTransactionReceipt", [hash])) as {
              status?: Hex;
              gasUsed?: Hex;
            } | null;
            const success = receipt?.status === "0x1";
            const used = receipt?.gasUsed ? BigInt(receipt.gasUsed) : BigInt(0);
            gasUsed += used;
            results.push({
              success,
              returnData: ZERO,
              gasUsed: used,
              error: success ? undefined : "Transaction reverted on fork",
            });
            if (!success) break;
          } catch {
            const r = await callOne(tx);
            results.push(r);
            gasUsed += r.gasUsed || BigInt(0);
            if (!r.success) break;
          }
        }
        return { results, gasUsed };
      },
    };
  }

  throw new Error(
    "Fork simulation is not configured. Set TENDERLY_ACCESS_KEY + TENDERLY_ACCOUNT_SLUG + TENDERLY_PROJECT_SLUG, or EVM_FORK_RPC_URL.",
  );
}

export function formatWei(wei: bigint): string {
  return formatEther(wei);
}

export { ATTACKER };
