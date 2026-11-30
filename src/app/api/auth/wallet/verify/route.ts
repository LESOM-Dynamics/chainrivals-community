import { NextResponse } from "next/server";
import { buildChallengeMessage, readChallenge, walletAuthSecret } from "@/lib/server/walletAuth/challenge";
import { verifyWalletProof } from "@/lib/server/walletAuth/verify";
import { consumeNonce, issueWalletSession } from "@/lib/server/walletAuth/session";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { burstGuard } from "@/lib/server/rateLimit";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const limited = burstGuard(request, "wallet-verify", 20);
  if (limited) return limited;

  const secret = walletAuthSecret();
  const admin = getSupabaseAdmin();
  if (!secret || !admin) {
    return NextResponse.json({ error: "Wallet sign-in is not configured on this deployment." }, { status: 503 });
  }

  const body = await request.json().catch(() => null);
  let payload;
  try {
    payload = readChallenge(body?.token, secret);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  const message = buildChallengeMessage(payload);
  const proof = {
    signature: typeof body?.signature === "string" ? body.signature : "",
    publicKey: typeof body?.publicKey === "string" ? body.publicKey : undefined,
    fullMessage: typeof body?.fullMessage === "string" ? body.fullMessage : undefined,
    chainId: typeof body?.chainId === "string" ? body.chainId : undefined,
  };
  if (!(await verifyWalletProof(payload, message, proof))) {
    return NextResponse.json({ error: "The wallet signature could not be verified for this address." }, { status: 401 });
  }

  try {
    await consumeNonce(admin, payload.nonce);
    const session = await issueWalletSession(admin, payload);
    return NextResponse.json({ tokenHash: session.tokenHash, address: payload.address, ecosystem: payload.ecosystem });
  } catch (error: any) {
    console.error("Wallet sign-in failed", error);
    return NextResponse.json({ error: error?.message || "Wallet sign-in failed." }, { status: 500 });
  }
}
