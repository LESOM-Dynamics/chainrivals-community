import type { WalletProvider } from "@/wallet/types";

declare global {
  interface Window {
    ethereum?: any;
  }
}

const walletMeta = [
  { id: "metamask", name: "MetaMask", icon: "🦊", check: (p: any) => p?.isMetaMask },
  { id: "coinbase", name: "Coinbase Wallet", icon: "🪙", check: (p: any) => p?.isCoinbaseWallet },
  { id: "brave", name: "Brave Wallet", icon: "🦁", check: (p: any) => p?.isBraveWallet },
  { id: "phantom", name: "Phantom (EVM)", icon: "👻", check: (p: any) => p?.isPhantom },
  { id: "walletconnect", name: "WalletConnect Compatible", icon: "🔗", check: (p: any) => p?.isWalletConnect },
];

export function getAvailableWalletProviders(): WalletProvider[] {
  const eth = window.ethereum;
  if (!eth) return [];

  const providers = eth.providers?.length ? eth.providers : [eth];
  const found = providers.map((provider: any) => {
    const meta = walletMeta.find((entry) => entry.check(provider));
    if (meta) return { ...meta, provider };
    return { id: "injected", name: "Injected Wallet", icon: "🧩", provider };
  });

  const unique = new Map<string, WalletProvider>();
  found.forEach((wallet) => unique.set(wallet.id, wallet));
  return [...unique.values()];
}

export function toChecksumLike(address: string) {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}
