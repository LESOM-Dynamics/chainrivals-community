"use client";

import { useEffect, useState } from "react";
import { useAccount, useSignMessage } from "wagmi";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import type { EcosystemId } from "@/adapters/types";
import { colors } from "@/design-system/tokens";
import { WalletButton } from "@/components/WalletButton";
import { useAuth } from "@/contexts/AuthContext";
import {
  connectWallet,
  detectWallets,
  onWalletsChanged,
  NON_EVM_ECOSYSTEMS,
  type ConnectedWallet,
  type NonEvmEcosystem,
  type WalletOption,
} from "@/wallet/ecosystemWallets";
import { signInWithEvmWallet, signInWithWallet } from "@/wallet/walletSignIn";

type Props = {
  ecosystem: EcosystemId;
  /** "connect" fills an address for scanning; "signin" connects and signs in immediately. */
  mode?: "connect" | "signin";
  onAddress?: (address: string) => void;
  onSignedIn?: () => void;
};

const btn = (busy: boolean) => ({
  display: "inline-flex", alignItems: "center", gap: 6,
  padding: "8px 12px", borderRadius: 8, border: `1px solid hsl(var(--primary) / 0.3)`,
  background: "hsl(var(--primary) / 0.1)", color: colors.primary,
  fontFamily: "var(--font-mono)", fontSize: 11, fontWeight: 700,
  cursor: busy ? "wait" : "pointer",
  minHeight: 36,
}) as const;

const short = (a: string) => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

function isNonEvm(ecosystem: EcosystemId): ecosystem is NonEvmEcosystem {
  return (NON_EVM_ECOSYSTEMS as string[]).includes(ecosystem);
}

export function EcosystemWalletConnect({ ecosystem, mode = "connect", onAddress, onSignedIn }: Props) {
  const { isAnonymous } = useAuth();
  const [wallets, setWallets] = useState<WalletOption[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [connected, setConnected] = useState<ConnectedWallet | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    setConnected(null); setError(""); setNotice("");
    if (!isNonEvm(ecosystem)) return;
    let active = true;
    const refresh = () => detectWallets(ecosystem).then((list) => { if (active) setWallets(list); });
    refresh();
    const off = onWalletsChanged(refresh);
    return () => { active = false; off(); };
  }, [ecosystem]);

  if (ecosystem === "evm") return <EvmWalletConnect mode={mode} onSignedIn={onSignedIn} />;
  if (!isNonEvm(ecosystem)) return null;

  async function signIn(conn: ConnectedWallet) {
    setBusy(`signin:${conn.walletId}`); setError("");
    try {
      await signInWithWallet(conn);
      setNotice(`Signed in as ${short(conn.address)}.`);
      onSignedIn?.();
    } catch (e: any) {
      setError(e?.message || "Wallet sign-in failed.");
    } finally {
      setBusy(null);
    }
  }

  async function choose(option: WalletOption) {
    setBusy(option.id); setError(""); setNotice("");
    try {
      const conn = await connectWallet(option.ecosystem, option.id);
      setConnected(conn);
      if (mode === "signin") {
        setBusy(null);
        await signIn(conn);
        return;
      }
      onAddress?.(conn.address);
      setNotice(`${conn.walletName} connected. You can now browse or scan it.`);
    } catch (e: any) {
      setError(e?.message || "Wallet connection failed.");
    } finally {
      setBusy(null);
    }
  }

  const verb = mode === "signin" ? "Sign in with" : "Connect";

  return (
    <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        {wallets.map((w) =>
          w.installed ? (
            <button key={w.id} type="button" onClick={() => choose(w)} disabled={busy !== null} style={btn(busy === w.id)}>
              {w.icon ? <img src={w.icon} alt="" width={14} height={14} style={{ borderRadius: 3 }} /> : null}
              {busy === w.id ? "CONNECTING…" : `${verb} ${w.name}`}
            </button>
          ) : (
            <a key={w.id} href={w.installUrl} target="_blank" rel="noreferrer" style={{ ...btn(false), textDecoration: "none" }}>
              Install {w.name} ↗
            </a>
          ),
        )}
        {mode === "connect" && connected && isAnonymous && (
          <button type="button" onClick={() => signIn(connected)} disabled={busy !== null} style={btn(busy?.startsWith("signin") ?? false)}>
            {busy?.startsWith("signin") ? "WAITING FOR SIGNATURE…" : `Sign in as ${short(connected.address)}`}
          </button>
        )}
      </div>
      {busy?.startsWith("signin") && (
        <span style={{ color: colors.muted, fontSize: 10, fontFamily: "var(--font-mono)" }}>
          Approve the sign-in message in your wallet. It does not send a transaction or cost fees.
        </span>
      )}
      {notice && !error && <span style={{ color: colors.muted, fontSize: 10, fontFamily: "var(--font-mono)" }}>{notice}</span>}
      {error && <span style={{ color: "#f87171", fontSize: 10, fontFamily: "var(--font-mono)" }}>{error}</span>}
    </div>
  );
}

/** EVM wallets connect through RainbowKit; signing in is a personal_sign over the same server challenge. */
function EvmWalletConnect({ mode, onSignedIn }: Pick<Props, "mode" | "onSignedIn">) {
  const { isAnonymous } = useAuth();
  const { address, chainId, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const { openConnectModal } = useConnectModal();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function signIn() {
    if (!address) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await signInWithEvmWallet(address, chainId, (message) => signMessageAsync({ account: address, message }));
      setNotice(`Signed in as ${short(address)}.`);
      onSignedIn?.();
    } catch (e: any) {
      setError(/user rejected|denied/i.test(e?.message ?? "") ? "Signature request was rejected in your wallet." : e?.shortMessage || e?.message || "Wallet sign-in failed.");
    } finally {
      setBusy(false);
    }
  }

  const canSignIn = isConnected && !!address && (mode === "signin" || isAnonymous);

  return (
    <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        {mode === "connect" || isConnected ? (
          <WalletButton />
        ) : (
          <button type="button" onClick={() => openConnectModal?.()} disabled={!openConnectModal} style={btn(false)}>
            Connect an EVM wallet
          </button>
        )}
        {canSignIn && (
          <button type="button" onClick={signIn} disabled={busy} style={btn(busy)}>
            {busy ? "WAITING FOR SIGNATURE…" : `Sign in as ${short(address!)}`}
          </button>
        )}
      </div>
      {busy && (
        <span style={{ color: colors.muted, fontSize: 10, fontFamily: "var(--font-mono)" }}>
          Approve the sign-in message in your wallet. It does not send a transaction or cost fees.
        </span>
      )}
      {notice && !error && <span style={{ color: colors.muted, fontSize: 10, fontFamily: "var(--font-mono)" }}>{notice}</span>}
      {error && <span style={{ color: "#f87171", fontSize: 10, fontFamily: "var(--font-mono)" }}>{error}</span>}
    </div>
  );
}
