import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { ConnectorCredentials } from "./types";

const ALGO = "aes-256-gcm";

function keyMaterial(): Buffer | null {
  const raw = process.env.CONNECTORS_ENCRYPTION_KEY || process.env.WALLET_AUTH_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!raw || raw.length < 16) return null;
  return createHash("sha256").update(raw).digest();
}

export function connectorsVaultConfigured(): boolean {
  return Boolean(keyMaterial());
}

/** Encrypt credentials JSON. Returns null if vault key is unavailable. */
export function encryptCredentials(credentials: ConnectorCredentials): string | null {
  const key = keyMaterial();
  if (!key) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, key, iv);
  const plaintext = Buffer.from(JSON.stringify(credentials), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64url")}:${tag.toString("base64url")}:${encrypted.toString("base64url")}`;
}

export function decryptCredentials(payload: string | null | undefined): ConnectorCredentials {
  if (!payload) return {};
  const key = keyMaterial();
  if (!key) throw new Error("Connector vault is not configured (set CONNECTORS_ENCRYPTION_KEY).");
  const [version, ivB64, tagB64, dataB64] = payload.split(":");
  if (version !== "v1" || !ivB64 || !tagB64 || !dataB64) throw new Error("Invalid credential payload.");
  const decipher = createDecipheriv(ALGO, key, Buffer.from(ivB64, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(dataB64, "base64url")), decipher.final()]);
  const parsed = JSON.parse(decrypted.toString("utf8"));
  if (!parsed || typeof parsed !== "object") return {};
  return parsed as ConnectorCredentials;
}
