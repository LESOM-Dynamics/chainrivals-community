import { NextResponse } from "next/server";
import { getEdition } from "@/lib/edition";
import { isForkSimConfigured } from "@/lib/server/simulation/config";
import { telemetryDisabledReason } from "@/lib/server/telemetry/heartbeat";

export const runtime = "nodejs";

export async function GET() {
  const aiProviders = [process.env.OPENAI_API_KEY && "openai", process.env.ANTHROPIC_API_KEY && "claude", process.env.GEMINI_API_KEY && "gemini", process.env.OPENROUTER_API_KEY && "openrouter"].filter(Boolean);
  const checks = {
    ai: aiProviders.length > 0,
    evmExplorer: Boolean(process.env.ETHERSCAN_API_KEY),
    suiMainnet: Boolean(process.env.SUI_MAINNET_RPC_URL),
    suiTestnet: Boolean(process.env.SUI_TESTNET_RPC_URL),
    walletConnect: Boolean(process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID),
    threatFeed: Boolean(process.env.THREAT_INTEL_FEED_URL),
    solanaDeploymentIndexer: Boolean(process.env.SOLANA_PROGRAM_INDEXER_URL),
    stellarDeploymentIndexer: Boolean(process.env.STELLAR_CONTRACT_INDEXER_URL),
    forkSimulation: isForkSimConfigured(),
  };
  const ready = checks.ai && checks.evmExplorer && checks.walletConnect;
  const telemetryOff = telemetryDisabledReason();
  // Transparency: say whether this install sends the anonymous heartbeat (docs/TELEMETRY.md).
  const telemetry = { heartbeat: telemetryOff ? "off" : "on", reason: telemetryOff };
  return NextResponse.json({ status: ready ? "ready" : "configuration-required", edition: getEdition(), checks, aiProviders, telemetry, note: "Configuration presence only; no credentials are tested or exposed." }, { status: ready ? 200 : 503 });
}
