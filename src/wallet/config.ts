import { getDefaultConfig } from "@rainbow-me/rainbowkit";
import { injectedWallet } from "@rainbow-me/rainbowkit/wallets";
import {
  mainnet,
  polygon,
  base,
  arbitrum,
  optimism,
  bsc,
  avalanche,
  arc as arcBase,
  sepolia,
  baseSepolia,
  arbitrumSepolia,
  optimismSepolia,
  arcTestnet as arcTestnetBase,
} from "wagmi/chains";

// viem's `arc` ships without an RPC URL and `arcTestnet` points at the old arcscan.app explorer,
// so pin both to the endpoints in Arc's docs (https://docs.arc.io/arc/references/connect-to-arc).
const arc = {
  ...arcBase,
  rpcUrls: { default: { http: ["https://rpc.mainnet.arc.io"] } },
  blockExplorers: { default: { name: "Arc Explorer", url: "https://explorer.arc.io" } },
};
const arcTestnet = {
  ...arcTestnetBase,
  rpcUrls: { default: { http: ["https://rpc.testnet.arc.io"] } },
  blockExplorers: { default: { name: "Arc Testnet Explorer", url: "https://explorer.testnet.arc.io" } },
};

// Without a WalletConnect (Reown) project id, offer browser-extension wallets only. A placeholder
// id used to stand in here, which made every visitor's browser call WalletConnect's servers with
// an id they reject (and log errors) even though nobody had configured WalletConnect.
const configuredProjectId = (process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || "").trim();
export const walletConnectEnabled = configuredProjectId.length > 0;
// RainbowKit requires some id to build its config; it is unused when only the injected wallet is offered.
const projectId = configuredProjectId || "walletconnect-not-configured";

export const wagmiConfig = getDefaultConfig({
  appName: "ChainRivals",
  projectId,
  ...(walletConnectEnabled ? {} : { wallets: [{ groupName: "Browser wallet", wallets: [injectedWallet] }] }),
  chains: [
    mainnet,
    polygon,
    base,
    arbitrum,
    optimism,
    bsc,
    avalanche,
    arc,
    sepolia,
    baseSepolia,
    arbitrumSepolia,
    optimismSepolia,
    arcTestnet,
  ],
  ssr: true,
});
