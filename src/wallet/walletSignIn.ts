import { supabase } from "@/integrations/supabase/client";
import { signChallenge, type ConnectedWallet } from "./ecosystemWallets";

async function post(url: string, body: unknown) {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.error) throw new Error(data?.error || "Wallet sign-in failed.");
  return data;
}

type Challenge = { message: string; token: string; nonce: string; recipient: string };

/** Signs a one-time server challenge with `sign`, then exchanges the verified proof for a ChainRivals session. */
async function signInWithProof(ecosystem: string, address: string, sign: (challenge: Challenge) => Promise<object>): Promise<void> {
  if (!supabase) throw new Error("Accounts are not configured on this deployment.");
  const challenge: Challenge = await post("/api/auth/wallet/challenge", { ecosystem, address });
  const signed = await sign(challenge);
  const { tokenHash } = await post("/api/auth/wallet/verify", { token: challenge.token, ...signed });
  const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: "email" });
  if (error) throw new Error(error.message || "Could not start your session.");
}

/** Proves wallet ownership by signing a one-time challenge, then starts a ChainRivals session. */
export function signInWithWallet(conn: ConnectedWallet): Promise<void> {
  return signInWithProof(conn.ecosystem, conn.address, (c) => signChallenge(conn, c.message, c.nonce, c.recipient));
}

/** EVM variant: `signMessage` is wagmi's personal_sign for the connected account. */
export function signInWithEvmWallet(address: string, chainId: number | undefined, signMessage: (message: string) => Promise<string>): Promise<void> {
  return signInWithProof("evm", address, async (c) => ({
    signature: await signMessage(c.message),
    ...(chainId ? { chainId: String(chainId) } : {}),
  }));
}
