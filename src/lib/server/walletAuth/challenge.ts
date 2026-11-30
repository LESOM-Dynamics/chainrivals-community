import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getAddress } from "viem";

export const WALLET_ECOSYSTEMS = ["evm", "solana", "stellar", "aptos", "sui", "near"] as const;
export type WalletEcosystem = (typeof WALLET_ECOSYSTEMS)[number];

const ECOSYSTEM_LABEL: Record<WalletEcosystem, string> = {
  evm: "Ethereum",
  solana: "Solana",
  stellar: "Stellar",
  aptos: "Aptos",
  sui: "Sui",
  near: "NEAR",
};

const CHALLENGE_TTL_MS = 5 * 60 * 1000;

export interface ChallengePayload {
  ecosystem: WalletEcosystem;
  address: string;
  domain: string;
  uri: string;
  nonce: string;
  issuedAt: string;
  expiresAt: string;
}

export function isWalletEcosystem(value: unknown): value is WalletEcosystem {
  return typeof value === "string" && (WALLET_ECOSYSTEMS as readonly string[]).includes(value);
}

export function walletAuthSecret(): string | null {
  const explicit = process.env.WALLET_AUTH_SECRET;
  if (explicit && explicit.length >= 32) return explicit;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (serviceKey) return createHash("sha256").update(`chainrivals-wallet-auth:${serviceKey}`).digest("hex");
  return null;
}

/** Normalizes an address so the same account always maps to the same user. */
export function canonicalAddress(ecosystem: WalletEcosystem, address: string): string {
  const trimmed = address.trim();
  if (ecosystem === "evm") return getAddress(trimmed.toLowerCase());
  if (ecosystem === "stellar") return trimmed.toUpperCase();
  if (ecosystem === "near") return trimmed.toLowerCase();
  if (ecosystem === "aptos" || ecosystem === "sui") {
    const hex = trimmed.toLowerCase().replace(/^0x/, "");
    return `0x${hex.padStart(64, "0")}`;
  }
  return trimmed;
}

export function buildChallengeMessage(p: ChallengePayload): string {
  return [
    `${p.domain} wants you to sign in to ChainRivals with your ${ECOSYSTEM_LABEL[p.ecosystem]} account:`,
    p.address,
    "",
    "Signing this message proves you control this address. It does not send a transaction or cost any fees.",
    "",
    `URI: ${p.uri}`,
    `Ecosystem: ${p.ecosystem}`,
    `Nonce: ${p.nonce}`,
    `Issued At: ${p.issuedAt}`,
    `Expiration Time: ${p.expiresAt}`,
  ].join("\n");
}

function sign(body: string, secret: string): string {
  return createHmac("sha256", secret).update(body).digest("base64url");
}

export function createChallenge(
  input: { ecosystem: WalletEcosystem; address: string; domain: string; uri: string },
  secret: string,
  now = Date.now(),
): { message: string; token: string; payload: ChallengePayload } {
  const payload: ChallengePayload = {
    ecosystem: input.ecosystem,
    address: canonicalAddress(input.ecosystem, input.address),
    domain: input.domain,
    uri: input.uri,
    nonce: randomBytes(16).toString("hex"),
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + CHALLENGE_TTL_MS).toISOString(),
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return { message: buildChallengeMessage(payload), token: `${body}.${sign(body, secret)}`, payload };
}

export function readChallenge(token: unknown, secret: string, now = Date.now()): ChallengePayload {
  if (typeof token !== "string" || !token.includes(".")) throw new Error("Missing or malformed sign-in challenge.");
  const [body, mac] = token.split(".");
  const expected = Buffer.from(sign(body, secret));
  const given = Buffer.from(mac ?? "");
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    throw new Error("Sign-in challenge failed integrity check.");
  }
  let payload: ChallengePayload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    throw new Error("Sign-in challenge could not be decoded.");
  }
  if (!isWalletEcosystem(payload.ecosystem)) throw new Error("Unsupported wallet ecosystem.");
  if (Date.parse(payload.expiresAt) < now) throw new Error("Sign-in challenge expired. Please try again.");
  return payload;
}
