import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import type { WalletState } from "@/wallet/types";

type WalletContextShape = WalletState & {
  connect: (provider?: any) => Promise<void>;
  disconnect: () => void;
  switchNetwork: (chainId: number) => Promise<void>;
  provider: any;
  error: string | null;
};

const WalletContext = createContext<WalletContextShape | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [provider, setProvider] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  async function connect(p = window.ethereum) {
    if (!p) {
      setError("No injected wallet detected.");
      return;
    }
    try {
      const accounts = await p.request({ method: "eth_requestAccounts" });
      const chainHex = await p.request({ method: "eth_chainId" });
      setProvider(p);
      setAddress(accounts?.[0] ?? null);
      setChainId(Number.parseInt(chainHex, 16));
      setError(null);
    } catch (e: any) {
      setError(e?.message ?? "Failed to connect wallet.");
    }
  }

  function disconnect() {
    setAddress(null);
    setChainId(null);
    setProvider(null);
  }

  async function switchNetwork(targetChainId: number) {
    if (!provider) return;
    try {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: `0x${targetChainId.toString(16)}` }] });
    } catch (e: any) {
      setError(e?.message ?? "Could not switch network.");
    }
  }

  useEffect(() => {
    if (!provider) return;
    const onAccountsChanged = (accounts: string[]) => setAddress(accounts?.[0] ?? null);
    const onChainChanged = (chainHex: string) => setChainId(Number.parseInt(chainHex, 16));
    provider.on?.("accountsChanged", onAccountsChanged);
    provider.on?.("chainChanged", onChainChanged);
    return () => {
      provider.removeListener?.("accountsChanged", onAccountsChanged);
      provider.removeListener?.("chainChanged", onChainChanged);
    };
  }, [provider]);

  const value = useMemo(() => ({
    address,
    chainId,
    isConnected: Boolean(address),
    connect,
    disconnect,
    switchNetwork,
    provider,
    error,
  }), [address, chainId, provider, error]);

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet() {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet must be used within WalletProvider.");
  return ctx;
}
