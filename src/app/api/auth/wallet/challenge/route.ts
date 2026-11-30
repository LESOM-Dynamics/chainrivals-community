import { NextResponse } from "next/server";
import { getAdapter } from "@/adapters/registry";
import { createChallenge, isWalletEcosystem, walletAuthSecret } from "@/lib/server/walletAuth/challenge";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { burstGuard } from "@/lib/server/rateLimit";

export const runtime = "nodejs";

function appOrigin(request: Request): URL {
  const configured = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL;
  return new URL(configured || new URL(request.url).origin);
}

export async function POST(request: Request) {
  const limited = burstGuard(request, "wallet-challenge", 20);
  if (limited) return limited;

  const secret = walletAuthSecret();
  if (!secret || !getSupabaseAdmin()) {
    return NextResponse.json({ error: "Wallet sign-in is not configured on this deployment." }, { status: 503 });
  }

  const body = await request.json().catch(() => null);
  const ecosystem = body?.ecosystem;
  const address = typeof body?.address === "string" ? body.address.trim() : "";
  if (!isWalletEcosystem(ecosystem)) {
    return NextResponse.json({ error: "Wallet sign-in supports EVM, Solana, Stellar, Aptos, Sui, and NEAR." }, { status: 400 });
  }
  const validation = getAdapter(ecosystem).validateAddress(address);
  if (!address || !validation.ok) {
    return NextResponse.json({ error: validation.hint || "Invalid wallet address." }, { status: 400 });
  }

  const origin = appOrigin(request);
  const { message, token, payload } = createChallenge({ ecosystem, address, domain: origin.host, uri: origin.origin }, secret);
  return NextResponse.json({ message, token, nonce: payload.nonce, address: payload.address, recipient: payload.domain });
}
