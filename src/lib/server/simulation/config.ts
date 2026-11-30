import type { ForkBackend } from "./types";

export interface ForkConfig {
  backend: ForkBackend;
  tenderly?: {
    accessKey: string;
    accountSlug: string;
    projectSlug: string;
  };
  forkRpcUrl?: string;
}

export function resolveForkConfig(): ForkConfig {
  const accessKey = process.env.TENDERLY_ACCESS_KEY?.trim();
  const accountSlug = process.env.TENDERLY_ACCOUNT_SLUG?.trim();
  const projectSlug = process.env.TENDERLY_PROJECT_SLUG?.trim();
  if (accessKey && accountSlug && projectSlug) {
    return { backend: "tenderly", tenderly: { accessKey, accountSlug, projectSlug } };
  }

  const forkRpcUrl = process.env.EVM_FORK_RPC_URL?.trim();
  if (forkRpcUrl) {
    return { backend: "fork-rpc", forkRpcUrl };
  }

  return { backend: "none" };
}

export function isForkSimConfigured(): boolean {
  return resolveForkConfig().backend !== "none";
}
