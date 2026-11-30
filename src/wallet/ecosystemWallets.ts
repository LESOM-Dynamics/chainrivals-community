import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { base64, hex } from "@scure/base";
import type { NearConnector, NearWalletBase } from "@hot-labs/near-connect";

export type NonEvmEcosystem = "solana" | "stellar" | "aptos" | "sui" | "near";

export const NON_EVM_ECOSYSTEMS: NonEvmEcosystem[] = ["solana", "near", "stellar", "aptos", "sui"];

export const ECOSYSTEM_LABEL: Record<NonEvmEcosystem, string> = {
  solana: "Solana",
  stellar: "Stellar",
  aptos: "Aptos",
  sui: "Sui",
  near: "NEAR",
};

export interface WalletOption {
  id: string;
  name: string;
  icon?: string;
  ecosystem: NonEvmEcosystem;
  installed: boolean;
  installUrl?: string;
}

export interface ConnectedWallet {
  ecosystem: NonEvmEcosystem;
  walletId: string;
  walletName: string;
  address: string;
  publicKey?: string;
  standard?: Wallet;
  account?: WalletAccount;
  near?: NearWalletBase;
}

export interface SignedChallenge {
  signature: string;
  publicKey?: string;
  fullMessage?: string;
}

/** Wallets suggested when none are installed for an ecosystem. */
const SUGGESTED: Record<NonEvmEcosystem, { name: string; installUrl: string }[]> = {
  solana: [
    { name: "Phantom", installUrl: "https://phantom.com/download" },
    { name: "Solflare", installUrl: "https://solflare.com/download" },
  ],
  stellar: [{ name: "Freighter", installUrl: "https://www.freighter.app/" }],
  aptos: [{ name: "Petra", installUrl: "https://petra.app/" }],
  sui: [
    { name: "Slush", installUrl: "https://slush.app/" },
    { name: "Suiet", installUrl: "https://suiet.app/" },
  ],
  near: [],
};

const NEAR_CONNECT_ID = "near-connect";
let nearConnector: Promise<NearConnector> | null = null;

/**
 * NEAR wallets (Meteor, HOT, Intear, MyNearWallet, …) are listed by NEAR Connect,
 * which loads each wallet's adapter into a sandboxed iframe. Only wallets that can
 * sign NEP-413 messages are offered.
 */
function getNearConnector(): Promise<NearConnector> {
  if (!nearConnector) {
    nearConnector = import("@hot-labs/near-connect").then(
      ({ NearConnector }) => new NearConnector({ network: "mainnet", features: { signMessage: true } }),
    );
    nearConnector.catch(() => { nearConnector = null; });
  }
  return nearConnector;
}

const CHAIN_PREFIX: Record<"solana" | "aptos" | "sui", string> = { solana: "solana:", aptos: "aptos:", sui: "sui:" };
const SIGN_FEATURE: Record<"solana" | "aptos" | "sui", string> = {
  solana: "solana:signMessage",
  aptos: "aptos:signMessage",
  sui: "sui:signPersonalMessage",
};
const CONNECT_FEATURE: Record<"solana" | "aptos" | "sui", string> = {
  solana: "standard:connect",
  aptos: "aptos:connect",
  sui: "standard:connect",
};

const utf8 = (s: string) => new TextEncoder().encode(s);

function toBytes(value: any): Uint8Array | null {
  if (!value) return null;
  if (value instanceof Uint8Array) return value;
  if (Array.isArray(value)) return Uint8Array.from(value);
  if (value?.type === "Buffer" && Array.isArray(value.data)) return Uint8Array.from(value.data);
  if (typeof value.toUint8Array === "function") return value.toUint8Array();
  return null;
}

function toHex(value: any): string {
  if (typeof value === "string") return value;
  const bytes = toBytes(value);
  if (bytes) return `0x${hex.encode(bytes)}`;
  return String(value?.toString?.() ?? "");
}

function standardWallets(): readonly Wallet[] {
  if (typeof window === "undefined") return [];
  return getWallets().get();
}

function supports(wallet: Wallet, ecosystem: "solana" | "aptos" | "sui"): boolean {
  return wallet.chains.some((c) => c.startsWith(CHAIN_PREFIX[ecosystem])) && SIGN_FEATURE[ecosystem] in wallet.features;
}

function legacyPetra(): any {
  return typeof window !== "undefined" ? (window as any).aptos : undefined;
}

async function freighterInstalled(): Promise<boolean> {
  try {
    const freighter = await import("@stellar/freighter-api");
    const result = await freighter.isConnected();
    return Boolean(result?.isConnected);
  } catch {
    return false;
  }
}

/** Installed wallets for an ecosystem, followed by install suggestions when none are present. */
export async function detectWallets(ecosystem: NonEvmEcosystem): Promise<WalletOption[]> {
  const options: WalletOption[] = [];
  if (ecosystem === "near") {
    return [{ id: NEAR_CONNECT_ID, name: "NEAR wallet", ecosystem, installed: true }];
  }
  if (ecosystem === "stellar") {
    if (await freighterInstalled()) options.push({ id: "freighter", name: "Freighter", ecosystem, installed: true });
  } else {
    for (const wallet of standardWallets()) {
      if (supports(wallet, ecosystem)) options.push({ id: `std:${wallet.name}`, name: wallet.name, icon: wallet.icon, ecosystem, installed: true });
    }
    if (ecosystem === "aptos" && options.length === 0 && legacyPetra()?.connect) {
      options.push({ id: "legacy:petra", name: "Petra", ecosystem, installed: true });
    }
  }
  if (options.length > 0) return options;
  return SUGGESTED[ecosystem].map((s) => ({ id: `install:${s.name}`, name: s.name, ecosystem, installed: false, installUrl: s.installUrl }));
}

/** Calls `onChange` whenever a Wallet Standard wallet registers (extensions can load after the page). */
export function onWalletsChanged(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const wallets = getWallets();
  const offRegister = wallets.on("register", onChange);
  const offUnregister = wallets.on("unregister", onChange);
  return () => { offRegister(); offUnregister(); };
}

function approved<T>(response: any): T {
  if (response && typeof response === "object" && "status" in response) {
    if (response.status !== "Approved") throw new Error("The request was rejected in the wallet.");
    return response.args as T;
  }
  return response as T;
}

export async function connectWallet(ecosystem: NonEvmEcosystem, walletId: string): Promise<ConnectedWallet> {
  if (ecosystem === "near") {
    const connector = await getNearConnector();
    let wallet: NearWalletBase;
    try {
      wallet = await connector.connect();
    } catch (e: any) {
      throw new Error(/reject/i.test(e?.message ?? "") ? "Wallet selection was cancelled." : e?.message || "Could not connect a NEAR wallet.");
    }
    const [account] = await wallet.getAccounts();
    if (!account?.accountId) throw new Error(`${wallet.manifest.name} did not share an account.`);
    return { ecosystem, walletId, walletName: wallet.manifest.name, address: account.accountId, publicKey: account.publicKey, near: wallet };
  }

  if (ecosystem === "stellar") {
    const freighter = await import("@stellar/freighter-api");
    const access = await freighter.requestAccess();
    if (access.error || !access.address) throw new Error(access.error?.message || "Freighter did not share an address.");
    return { ecosystem, walletId, walletName: "Freighter", address: access.address };
  }

  if (walletId === "legacy:petra") {
    const petra = legacyPetra();
    const result = await petra.connect();
    const account = result?.address ? result : await petra.account();
    return { ecosystem, walletId, walletName: "Petra", address: toHex(account.address), publicKey: toHex(account.publicKey) };
  }

  const wallet = standardWallets().find((w) => `std:${w.name}` === walletId);
  if (!wallet) throw new Error("That wallet is no longer available. Reload the page and try again.");
  const connectFeature = (wallet.features as any)[CONNECT_FEATURE[ecosystem]];
  if (!connectFeature?.connect) throw new Error(`${wallet.name} does not support connecting to ${ECOSYSTEM_LABEL[ecosystem]}.`);

  if (ecosystem === "aptos") {
    const info = approved<any>(await connectFeature.connect());
    const address = toHex(info?.address);
    if (!address) throw new Error(`${wallet.name} did not share an address.`);
    return { ecosystem, walletId, walletName: wallet.name, address, publicKey: toHex(info?.publicKey), standard: wallet };
  }

  const { accounts } = await connectFeature.connect();
  const all: WalletAccount[] = accounts?.length ? accounts : (wallet.accounts as WalletAccount[]);
  const account = all.find((a) => a.chains.some((c) => c.startsWith(CHAIN_PREFIX[ecosystem]))) ?? all[0];
  if (!account?.address) throw new Error(`${wallet.name} did not share an address.`);
  return { ecosystem, walletId, walletName: wallet.name, address: account.address, standard: wallet, account };
}

/** Asks the wallet to sign the sign-in challenge. No transaction is created. */
export async function signChallenge(conn: ConnectedWallet, message: string, nonce: string, recipient?: string): Promise<SignedChallenge> {
  if (conn.ecosystem === "near") {
    if (!recipient) throw new Error("The sign-in challenge is missing its recipient.");
    const signed = await conn.near!.signMessage({ message, recipient, nonce: utf8(nonce), signerId: conn.address });
    if (!signed?.signature || !signed.publicKey) throw new Error("The wallet returned an incomplete signature.");
    if (signed.accountId && signed.accountId !== conn.address) throw new Error("The wallet signed with a different account.");
    return { signature: signed.signature, publicKey: signed.publicKey };
  }

  if (conn.ecosystem === "stellar") {
    const freighter = await import("@stellar/freighter-api");
    const result: any = await freighter.signMessage(message, { address: conn.address });
    if (result.error) throw new Error(result.error.message || "Freighter declined to sign.");
    if (result.signerAddress && result.signerAddress !== conn.address) throw new Error("Freighter signed with a different account.");
    const bytes = toBytes(result.signedMessage);
    const signature = bytes ? base64.encode(bytes) : String(result.signedMessage ?? "");
    if (!signature) throw new Error("Freighter returned no signature.");
    return { signature };
  }

  if (conn.walletId === "legacy:petra") {
    const out = await legacyPetra().signMessage({ message, nonce });
    return { signature: toHex(out.signature), fullMessage: out.fullMessage, publicKey: conn.publicKey };
  }

  const features = conn.standard!.features as any;
  if (conn.ecosystem === "aptos") {
    const out = approved<any>(await features["aptos:signMessage"].signMessage({ message, nonce }));
    const signature = toHex(out?.signature);
    if (!signature || !out?.fullMessage) throw new Error("The wallet returned an incomplete signature.");
    return { signature, fullMessage: out.fullMessage, publicKey: conn.publicKey };
  }

  if (conn.ecosystem === "solana") {
    const [out] = await features["solana:signMessage"].signMessage({ account: conn.account, message: utf8(message) });
    return { signature: base64.encode(out.signature) };
  }

  const out = await features["sui:signPersonalMessage"].signPersonalMessage({ account: conn.account, message: utf8(message) });
  return { signature: out.signature };
}
