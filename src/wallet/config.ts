import { getDefaultConfig } from "@rainbow-me/rainbowkit";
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

// `||`, not `??`: an empty NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID (as copied from .env.example)
// must fall back too, or RainbowKit throws while prerendering and the build fails.
const projectId =
  process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ||
  "e80723d38ab6cf5f8a5a7c8e9d0f1a2b3c4d5e6f";

export const wagmiConfig = getDefaultConfig({
  appName: "ChainRivals",
  projectId,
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
