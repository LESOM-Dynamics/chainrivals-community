import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { sha3_256 } from "@noble/hashes/sha3.js";
import { base32, base58, base64, hex } from "@scure/base";
import { isValidPersonalMessageSignature } from "@mysten/sui/verify";
import { SuiJsonRpcClient } from "@mysten/sui/jsonRpc";
import { createPublicClient, http, isHex, verifyMessage, type Hex } from "viem";
import { evmAdapter } from "@/adapters/evm/adapter";
import { nearQuery, nearRpcUrls } from "../nearRpc";
import { canonicalAddress, type ChallengePayload } from "./challenge";

export interface WalletProof {
  /** Signature bytes: hex (EVM, Aptos), base64 (Solana, Stellar, NEAR), or a serialized Sui signature (base64). */
  signature: string;
  /** Aptos: the account's Ed25519 public key as hex. NEAR: "ed25519:<base58>". */
  publicKey?: string;
  /** Aptos only: the exact text the wallet signed (AIP-62 `fullMessage`). */
  fullMessage?: string;
  /** EVM only: the chain the wallet is on, used to check smart-contract wallet signatures (EIP-1271 / EIP-6492). */
  chainId?: string;
}

const utf8 = (s: string) => new TextEncoder().encode(s);

function decodeHex(value: string): Uint8Array {
  return hex.decode(value.trim().toLowerCase().replace(/^0x/, ""));
}

function decodeFlexible(value: string): Uint8Array {
  const v = value.trim();
  if (/^(0x)?[0-9a-fA-F]+$/.test(v) && v.replace(/^0x/, "").length % 2 === 0 && v.replace(/^0x/, "").length >= 128) {
    return decodeHex(v);
  }
  return base64.decode(v);
}

function ed25519Verify(signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array): boolean {
  if (signature.length !== 64 || publicKey.length !== 32) return false;
  try {
    return ed25519.verify(signature, message, publicKey);
  } catch {
    return false;
  }
}

function crc16xmodem(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

/** Decodes a Stellar G... account id to its raw Ed25519 public key. */
export function stellarPublicKey(address: string): Uint8Array {
  const raw = base32.decode(address.trim().toUpperCase());
  if (raw.length !== 35 || raw[0] !== 6 << 3) throw new Error("Not a Stellar account address.");
  const checksum = raw[33] | (raw[34] << 8);
  if (crc16xmodem(raw.subarray(0, 33)) !== checksum) throw new Error("Stellar address checksum mismatch.");
  return raw.slice(1, 33);
}

export function verifySolana(message: string, address: string, proof: WalletProof): boolean {
  let publicKey: Uint8Array;
  try {
    publicKey = base58.decode(address);
  } catch {
    return false;
  }
  return ed25519Verify(decodeFlexible(proof.signature), utf8(message), publicKey);
}

/**
 * Freighter signs SEP-53 (sha256 of "Stellar Signed Message:\n" + message); older
 * releases signed sha256(message) or the raw bytes. All three bind the same challenge.
 */
export function verifyStellar(message: string, address: string, proof: WalletProof): boolean {
  let publicKey: Uint8Array;
  try {
    publicKey = stellarPublicKey(address);
  } catch {
    return false;
  }
  const signature = decodeFlexible(proof.signature);
  const candidates = [sha256(utf8(`Stellar Signed Message:\n${message}`)), sha256(utf8(message)), utf8(message)];
  return candidates.some((candidate) => ed25519Verify(signature, candidate, publicKey));
}

export function aptosAuthKey(publicKey: Uint8Array): string {
  const input = new Uint8Array(publicKey.length + 1);
  input.set(publicKey);
  input[publicKey.length] = 0x00;
  return `0x${hex.encode(sha3_256(input))}`;
}

const APTOS_FULLNODES = [
  process.env.APTOS_MAINNET_FULLNODE_URL || "https://fullnode.mainnet.aptoslabs.com/v1",
  process.env.APTOS_TESTNET_FULLNODE_URL || "https://fullnode.testnet.aptoslabs.com/v1",
];

async function aptosOnChainAuthKey(address: string): Promise<string | null> {
  for (const base of APTOS_FULLNODES) {
    try {
      const response = await fetch(`${base.replace(/\/$/, "")}/accounts/${address}`, { signal: AbortSignal.timeout(5000) });
      if (response.status === 404) continue;
      if (!response.ok) continue;
      const data = await response.json();
      if (typeof data?.authentication_key === "string") return canonicalAddress("aptos", data.authentication_key);
    } catch {
      // Try the next network; an unreachable node must not block sign-in for a fresh account.
    }
  }
  return null;
}

/**
 * AIP-62 wallets sign "APTOS\n[address/application/chainId lines]\nmessage: <m>\nnonce: <n>".
 * The address must be controlled by the key: either its on-chain authentication key
 * (which survives key rotation) or, for an account not yet on chain, the derived key.
 */
export async function verifyAptos(message: string, nonce: string, address: string, proof: WalletProof): Promise<boolean> {
  if (!proof.publicKey || !proof.fullMessage) return false;
  if (!proof.fullMessage.startsWith("APTOS\n") || !proof.fullMessage.endsWith(`message: ${message}\nnonce: ${nonce}`)) return false;
  let publicKey: Uint8Array;
  let signature: Uint8Array;
  try {
    publicKey = decodeHex(proof.publicKey);
    signature = decodeHex(proof.signature);
  } catch {
    return false;
  }
  if (!ed25519Verify(signature, utf8(proof.fullMessage), publicKey)) return false;
  const derived = aptosAuthKey(publicKey);
  const onChain = await aptosOnChainAuthKey(address);
  return (onChain ?? address) === derived;
}

function suiClient(): SuiJsonRpcClient | undefined {
  const url = process.env.SUI_MAINNET_RPC_URL;
  return url ? new SuiJsonRpcClient({ url, network: "mainnet" }) : undefined;
}

/** Handles every Sui signature scheme; zkLogin additionally needs SUI_MAINNET_RPC_URL. */
export async function verifySui(message: string, address: string, proof: WalletProof): Promise<boolean> {
  try {
    return await isValidPersonalMessageSignature(utf8(message), proof.signature, { address, client: suiClient() });
  } catch {
    return false;
  }
}

/** NEP-413 prefix tag: 2^31 + 413. */
const NEP413_TAG = 2147484061;

function borshString(value: string): Uint8Array {
  const bytes = utf8(value);
  const out = new Uint8Array(4 + bytes.length);
  new DataView(out.buffer).setUint32(0, bytes.length, true);
  out.set(bytes, 4);
  return out;
}

/** The 32-byte NEP-413 nonce for a challenge: its 32-character hex nonce as UTF-8. */
export function nearNonceBytes(nonce: string): Uint8Array {
  const bytes = utf8(nonce);
  if (bytes.length !== 32) throw new Error("NEAR sign-in nonce must be 32 bytes.");
  return bytes;
}

/** sha256(borsh(u32 tag) || borsh({ message, nonce: [u8; 32], recipient, callbackUrl: Option<String> })). */
export function nep413Hash(message: string, nonce: Uint8Array, recipient: string, callbackUrl?: string | null): Uint8Array {
  const parts = [
    new Uint8Array(4),
    borshString(message),
    nonce,
    borshString(recipient),
    callbackUrl == null ? Uint8Array.of(0) : new Uint8Array([1, ...borshString(callbackUrl)]),
  ];
  new DataView(parts[0].buffer).setUint32(0, NEP413_TAG, true);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) { out.set(p, offset); offset += p.length; }
  return sha256(out);
}

function nearPublicKey(value: string | undefined): Uint8Array | null {
  if (!value?.startsWith("ed25519:")) return null;
  try {
    const key = base58.decode(value.slice("ed25519:".length));
    return key.length === 32 ? key : null;
  } catch {
    return null;
  }
}

/** True when `publicKey` is a full-access key of `account` on mainnet or testnet. Fails closed. */
async function nearKeyHasFullAccess(account: string, publicKey: string): Promise<boolean> {
  const networks = account.endsWith(".testnet") ? ["near:testnet"] : ["near:mainnet", "near:testnet"];
  for (const network of networks) {
    try {
      const key = await nearQuery(nearRpcUrls(network), { request_type: "view_access_key", account_id: account, public_key: publicKey });
      if (key) return key.permission === "FullAccess";
    } catch {
      // Unreachable network: try the next one, and refuse if none answer.
    }
  }
  return false;
}

/**
 * NEP-413 signed message. The signing key must be a full-access key of the account
 * (or, for an implicit account, the key the account id is derived from).
 */
export async function verifyNear(message: string, nonce: string, recipient: string, uri: string, address: string, proof: WalletProof): Promise<boolean> {
  const publicKey = nearPublicKey(proof.publicKey);
  if (!publicKey) return false;
  let signature: Uint8Array;
  try {
    signature = decodeFlexible(proof.signature);
  } catch {
    return false;
  }
  const nonceBytes = nearNonceBytes(nonce);
  const signed = [null, uri].some((callbackUrl) => ed25519Verify(signature, nep413Hash(message, nonceBytes, recipient, callbackUrl), publicKey));
  if (!signed) return false;
  if (/^[0-9a-f]{64}$/.test(address) && hex.encode(publicKey) === address) return true;
  return nearKeyHasFullAccess(address, proof.publicKey!);
}

/**
 * EIP-191 personal_sign. EOAs are checked offline; anything else falls back to the
 * wallet's chain so smart-contract wallets (EIP-1271, and undeployed ones via EIP-6492) work.
 */
export async function verifyEvm(message: string, address: string, proof: WalletProof): Promise<boolean> {
  const signature = proof.signature.trim();
  if (!isHex(signature)) return false;
  const params = { address: address as Hex, message, signature: signature as Hex };
  try {
    if (await verifyMessage(params)) return true;
  } catch {
    // Not a 65-byte ECDSA signature; may still be a contract-wallet signature.
  }
  const chain = evmAdapter.chains.find((c) => c.id === proof.chainId);
  if (!chain?.rpcUrl) return false;
  try {
    return await createPublicClient({ transport: http(chain.rpcUrl, { timeout: 10_000 }) }).verifyMessage(params);
  } catch {
    return false;
  }
}

export async function verifyWalletProof(payload: ChallengePayload, message: string, proof: WalletProof): Promise<boolean> {
  if (!proof || typeof proof.signature !== "string" || !proof.signature) return false;
  switch (payload.ecosystem) {
    case "evm": return verifyEvm(message, payload.address, proof);
    case "solana": return verifySolana(message, payload.address, proof);
    case "stellar": return verifyStellar(message, payload.address, proof);
    case "aptos": return verifyAptos(message, payload.nonce, payload.address, proof);
    case "sui": return verifySui(message, payload.address, proof);
    case "near": return verifyNear(message, payload.nonce, payload.domain, payload.uri, payload.address, proof);
    default: return false;
  }
}
