import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ChallengePayload } from "./challenge";

/** Supabase accounts need an email; wallet users get a stable, non-deliverable one derived from the address. */
export function walletEmail(ecosystem: string, address: string): string {
  const domain = process.env.WALLET_AUTH_EMAIL_DOMAIN || "wallet.chainrivals.app";
  const digest = createHash("sha256").update(`${ecosystem}:${address}`).digest("hex").slice(0, 40);
  return `${ecosystem}-${digest}@${domain}`;
}

/** Rejects replayed challenges. Fails closed if the nonce table is missing. */
export async function consumeNonce(admin: SupabaseClient, nonce: string): Promise<void> {
  const { error } = await admin.from("wallet_auth_nonces").insert({ nonce });
  if (!error) return;
  if (error.code === "23505") throw new Error("This sign-in request was already used. Please try again.");
  throw new Error(`Wallet sign-in storage is unavailable (${error.message}). Run the Supabase migrations.`);
}

/**
 * Finds or creates the Supabase user for a verified wallet and returns a one-time
 * token hash the browser exchanges for a session via `supabase.auth.verifyOtp`.
 */
export async function issueWalletSession(admin: SupabaseClient, payload: ChallengePayload): Promise<{ tokenHash: string; email: string }> {
  const email = walletEmail(payload.ecosystem, payload.address);
  const { error: createError } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { auth_method: "wallet", wallet_address: payload.address, wallet_ecosystem: payload.ecosystem },
  });
  if (createError && createError.code !== "email_exists" && !/already (been )?registered|already exists/i.test(createError.message)) {
    throw new Error(`Could not create wallet account: ${createError.message}`);
  }

  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const tokenHash = data?.properties?.hashed_token;
  if (error || !tokenHash) throw new Error(`Could not start wallet session: ${error?.message || "no token returned"}`);
  return { tokenHash, email };
}
