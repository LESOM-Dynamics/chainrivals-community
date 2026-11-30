// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { base32, base58, base64, hex } from "@scure/base";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { buildChallengeMessage, canonicalAddress, createChallenge, readChallenge } from "./challenge";
import { aptosAuthKey, nearNonceBytes, nep413Hash, stellarPublicKey, verifyWalletProof } from "./verify";
import { walletEmail } from "./session";

const SECRET = "x".repeat(48);
const utf8 = (s: string) => new TextEncoder().encode(s);

function keypair() {
  const secretKey = ed25519.utils.randomSecretKey();
  return { secretKey, publicKey: ed25519.getPublicKey(secretKey) };
}

function stellarAddress(publicKey: Uint8Array): string {
  const payload = new Uint8Array(33);
  payload[0] = 6 << 3;
  payload.set(publicKey, 1);
  let crc = 0;
  for (const byte of payload) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  const full = new Uint8Array(35);
  full.set(payload);
  full[33] = crc & 0xff;
  full[34] = crc >> 8;
  return base32.encode(full);
}

function challengeFor(ecosystem: "evm" | "solana" | "stellar" | "aptos" | "sui" | "near", address: string) {
  const { token, message } = createChallenge({ ecosystem, address, domain: "chainrivals.test", uri: "https://chainrivals.test" }, SECRET);
  const payload = readChallenge(token, SECRET);
  return { token, message, payload };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("challenge tokens", () => {
  it("round-trips and rebuilds the exact signed message", () => {
    const { token, message } = createChallenge({ ecosystem: "sui", address: "0x2", domain: "a.test", uri: "https://a.test" }, SECRET);
    const payload = readChallenge(token, SECRET);
    expect(payload.address).toBe(`0x${"0".repeat(63)}2`);
    expect(buildChallengeMessage(payload)).toBe(message);
    expect(message).toContain("does not send a transaction");
  });

  it("rejects a tampered payload", () => {
    const { token } = createChallenge({ ecosystem: "solana", address: "11111111111111111111111111111111", domain: "a", uri: "https://a" }, SECRET);
    const [body, mac] = token.split(".");
    const forged = JSON.parse(Buffer.from(body, "base64url").toString());
    forged.address = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
    const forgedToken = `${Buffer.from(JSON.stringify(forged)).toString("base64url")}.${mac}`;
    expect(() => readChallenge(forgedToken, SECRET)).toThrow(/integrity/);
  });

  it("rejects a token signed with another secret", () => {
    const { token } = createChallenge({ ecosystem: "solana", address: "11111111111111111111111111111111", domain: "a", uri: "https://a" }, "y".repeat(48));
    expect(() => readChallenge(token, SECRET)).toThrow(/integrity/);
  });

  it("rejects an expired challenge", () => {
    const issued = Date.now() - 10 * 60 * 1000;
    const { token } = createChallenge({ ecosystem: "solana", address: "11111111111111111111111111111111", domain: "a", uri: "https://a" }, SECRET, issued);
    expect(() => readChallenge(token, SECRET)).toThrow(/expired/);
  });

  it("canonicalizes addresses per ecosystem", () => {
    expect(canonicalAddress("aptos", "0x1")).toBe(`0x${"0".repeat(63)}1`);
    expect(canonicalAddress("sui", "0xABC")).toBe(`0x${"0".repeat(61)}abc`);
    expect(canonicalAddress("stellar", "gabc")).toBe("GABC");
    expect(canonicalAddress("evm", "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48")).toBe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
  });

  it("derives a stable, short wallet email", () => {
    const email = walletEmail("sui", `0x${"a".repeat(64)}`);
    expect(email).toBe(walletEmail("sui", `0x${"a".repeat(64)}`));
    expect(email.split("@")[0].length).toBeLessThanOrEqual(64);
    expect(walletEmail("aptos", `0x${"a".repeat(64)}`)).not.toBe(email);
  });
});

describe("Solana proofs", () => {
  it("accepts a valid signature and rejects one from another key", async () => {
    const kp = keypair();
    const address = base58.encode(kp.publicKey);
    const { message, payload } = challengeFor("solana", address);
    const signature = base64.encode(ed25519.sign(utf8(message), kp.secretKey));
    expect(await verifyWalletProof(payload, message, { signature })).toBe(true);

    const other = keypair();
    const wrong = base64.encode(ed25519.sign(utf8(message), other.secretKey));
    expect(await verifyWalletProof(payload, message, { signature: wrong })).toBe(false);
  });

  it("rejects a signature over a different message", async () => {
    const kp = keypair();
    const { message, payload } = challengeFor("solana", base58.encode(kp.publicKey));
    const signature = base64.encode(ed25519.sign(utf8(`${message}!`), kp.secretKey));
    expect(await verifyWalletProof(payload, message, { signature })).toBe(false);
  });
});

describe("Stellar proofs", () => {
  it("decodes G addresses and rejects bad checksums", () => {
    const kp = keypair();
    const address = stellarAddress(kp.publicKey);
    expect(hex.encode(stellarPublicKey(address))).toBe(hex.encode(kp.publicKey));
    const broken = address.slice(0, -1) + (address.endsWith("A") ? "B" : "A");
    expect(() => stellarPublicKey(broken)).toThrow();
  });

  it("accepts SEP-53 and legacy Freighter signatures", async () => {
    const kp = keypair();
    const { message, payload } = challengeFor("stellar", stellarAddress(kp.publicKey));
    const sep53 = ed25519.sign(sha256(utf8(`Stellar Signed Message:\n${message}`)), kp.secretKey);
    const legacy = ed25519.sign(sha256(utf8(message)), kp.secretKey);
    expect(await verifyWalletProof(payload, message, { signature: base64.encode(sep53) })).toBe(true);
    expect(await verifyWalletProof(payload, message, { signature: base64.encode(legacy) })).toBe(true);
    const other = keypair();
    const forged = ed25519.sign(sha256(utf8(`Stellar Signed Message:\n${message}`)), other.secretKey);
    expect(await verifyWalletProof(payload, message, { signature: base64.encode(forged) })).toBe(false);
  });
});

describe("Aptos proofs", () => {
  function aptosProof(secretKey: Uint8Array, publicKey: Uint8Array, message: string, nonce: string) {
    const fullMessage = `APTOS\nmessage: ${message}\nnonce: ${nonce}`;
    return {
      fullMessage,
      publicKey: `0x${hex.encode(publicKey)}`,
      signature: `0x${hex.encode(ed25519.sign(utf8(fullMessage), secretKey))}`,
    };
  }

  it("accepts a fresh account whose address is the derived auth key", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    const kp = keypair();
    const address = aptosAuthKey(kp.publicKey);
    const { message, payload } = challengeFor("aptos", address);
    expect(await verifyWalletProof(payload, message, aptosProof(kp.secretKey, kp.publicKey, message, payload.nonce))).toBe(true);
  });

  it("uses the on-chain auth key so rotated keys work and stale keys fail", async () => {
    const original = keypair();
    const rotated = keypair();
    const address = aptosAuthKey(original.publicKey);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ authentication_key: aptosAuthKey(rotated.publicKey) })));
    const { message, payload } = challengeFor("aptos", address);
    expect(await verifyWalletProof(payload, message, aptosProof(rotated.secretKey, rotated.publicKey, message, payload.nonce))).toBe(true);
    expect(await verifyWalletProof(payload, message, aptosProof(original.secretKey, original.publicKey, message, payload.nonce))).toBe(false);
  });

  it("rejects a key that does not control the address", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    const owner = keypair();
    const attacker = keypair();
    const { message, payload } = challengeFor("aptos", aptosAuthKey(owner.publicKey));
    expect(await verifyWalletProof(payload, message, aptosProof(attacker.secretKey, attacker.publicKey, message, payload.nonce))).toBe(false);
  });

  it("rejects a fullMessage that does not embed the challenge", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    const kp = keypair();
    const { message, payload } = challengeFor("aptos", aptosAuthKey(kp.publicKey));
    const proof = aptosProof(kp.secretKey, kp.publicKey, "something else", payload.nonce);
    expect(await verifyWalletProof(payload, message, proof)).toBe(false);
  });
});

describe("NEAR proofs (NEP-413)", () => {
  function nearProof(secretKey: Uint8Array, publicKey: Uint8Array, message: string, nonce: string, recipient = "chainrivals.test") {
    return {
      publicKey: `ed25519:${base58.encode(publicKey)}`,
      signature: base64.encode(ed25519.sign(nep413Hash(message, nearNonceBytes(nonce), recipient), secretKey)),
    };
  }

  function accessKeyRpc(permission: unknown) {
    return vi.fn(async () => Response.json(permission ? { result: { nonce: 1, permission } } : { error: { name: "HANDLER_ERROR", cause: { name: "UNKNOWN_ACCESS_KEY" } } }));
  }

  it("accepts an implicit account signed by its own key without an RPC call", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const kp = keypair();
    const { message, payload } = challengeFor("near", hex.encode(kp.publicKey));
    expect(await verifyWalletProof(payload, message, nearProof(kp.secretKey, kp.publicKey, message, payload.nonce))).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts a named account when the key is a full-access key", async () => {
    vi.stubGlobal("fetch", accessKeyRpc("FullAccess"));
    const kp = keypair();
    const { message, payload } = challengeFor("near", "alice.near");
    expect(await verifyWalletProof(payload, message, nearProof(kp.secretKey, kp.publicKey, message, payload.nonce))).toBe(true);
  });

  it("rejects function-call keys and keys the account does not have", async () => {
    const kp = keypair();
    const { message, payload } = challengeFor("near", "alice.near");
    const proof = nearProof(kp.secretKey, kp.publicKey, message, payload.nonce);
    vi.stubGlobal("fetch", accessKeyRpc({ FunctionCall: { receiver_id: "app.near", method_names: [] } }));
    expect(await verifyWalletProof(payload, message, proof)).toBe(false);
    vi.stubGlobal("fetch", accessKeyRpc(null));
    expect(await verifyWalletProof(payload, message, proof)).toBe(false);
  });

  it("fails closed when NEAR RPC is unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    const kp = keypair();
    const { message, payload } = challengeFor("near", "alice.near");
    expect(await verifyWalletProof(payload, message, nearProof(kp.secretKey, kp.publicKey, message, payload.nonce))).toBe(false);
  });

  it("rejects a signature for another site or another key", async () => {
    vi.stubGlobal("fetch", accessKeyRpc("FullAccess"));
    const kp = keypair();
    const { message, payload } = challengeFor("near", hex.encode(kp.publicKey));
    expect(await verifyWalletProof(payload, message, nearProof(kp.secretKey, kp.publicKey, message, payload.nonce, "evil.test"))).toBe(false);
    const other = keypair();
    const swapped = { ...nearProof(other.secretKey, other.publicKey, message, payload.nonce), publicKey: `ed25519:${base58.encode(kp.publicKey)}` };
    expect(await verifyWalletProof(payload, message, swapped)).toBe(false);
  });
});

describe("Sui proofs", () => {
  it("accepts a personal-message signature from the address owner only", async () => {
    const kp = Ed25519Keypair.generate();
    const { message, payload } = challengeFor("sui", kp.toSuiAddress());
    const { signature } = await kp.signPersonalMessage(utf8(message));
    expect(await verifyWalletProof(payload, message, { signature })).toBe(true);

    const other = Ed25519Keypair.generate();
    const { signature: wrong } = await other.signPersonalMessage(utf8(message));
    expect(await verifyWalletProof(payload, message, { signature: wrong })).toBe(false);
  });
});

describe("EVM proofs (EIP-191)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("accepts a personal_sign from the address owner, whatever case the address was given in", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const { message, payload } = challengeFor("evm", account.address.toLowerCase());
    expect(payload.address).toBe(account.address);
    const signature = await account.signMessage({ message });
    expect(await verifyWalletProof(payload, message, { signature })).toBe(true);
  });

  it("rejects another key, another message, and non-hex signatures without touching the network", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const account = privateKeyToAccount(generatePrivateKey());
    const other = privateKeyToAccount(generatePrivateKey());
    const { message, payload } = challengeFor("evm", account.address);
    expect(await verifyWalletProof(payload, message, { signature: await other.signMessage({ message }) })).toBe(false);
    expect(await verifyWalletProof(payload, message, { signature: await account.signMessage({ message: `${message}!` }) })).toBe(false);
    expect(await verifyWalletProof(payload, message, { signature: "not-hex" })).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks the wallet's chain to check contract-wallet signatures, and fails closed when it is unreachable", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);
    const account = privateKeyToAccount(generatePrivateKey());
    const { message, payload } = challengeFor("evm", account.address);
    const contractSig = `0x${"ab".repeat(200)}`;
    expect(await verifyWalletProof(payload, message, { signature: contractSig, chainId: "8453" })).toBe(false);
    expect(fetchMock).toHaveBeenCalled();
    fetchMock.mockClear();
    expect(await verifyWalletProof(payload, message, { signature: contractSig, chainId: "not-a-chain" })).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
