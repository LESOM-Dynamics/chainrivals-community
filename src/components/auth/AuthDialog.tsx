import { useEffect, useState } from "react";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { SecondaryBtn, Spinner } from "@/components/shared-ui";
import { useAuth, type AuthDialogMode } from "@/contexts/AuthContext";
import { colors } from "@/design-system/tokens";
import { EcosystemWalletConnect } from "@/components/EcosystemWalletConnect";
import { ECOSYSTEM_LABEL, NON_EVM_ECOSYSTEMS, type NonEvmEcosystem } from "@/wallet/ecosystemWallets";
import { friendlyAuthError } from "@/lib/authErrors";
import { cn } from "@/lib/utils";

type WalletTab = "evm" | NonEvmEcosystem;
const WALLET_TABS: WalletTab[] = ["evm", ...NON_EVM_ECOSYSTEMS];
const WALLET_TAB_LABEL: Record<WalletTab, string> = { evm: "EVM", ...ECOSYSTEM_LABEL };

const MIN_PASSWORD = 6;

const COPY: Record<AuthDialogMode, { title: string; description: string; submit: string; busy: string }> = {
  signin: { title: "Sign in", description: "Sign in to access your account and usage history.", submit: "Sign in", busy: "Signing in…" },
  signup: { title: "Create account", description: "Sign up to get higher limits and sync usage across devices.", submit: "Sign up", busy: "Signing up…" },
  forgot: { title: "Reset password", description: "We'll email you a link to choose a new password.", submit: "Send reset link", busy: "Sending…" },
  reset: { title: "Choose a new password", description: "Enter a new password for your account.", submit: "Update password", busy: "Updating…" },
};

const INPUT_CLASS =
  "min-h-11 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring";
const LINK_CLASS = "rounded text-primary underline focus:outline-none focus:ring-2 focus:ring-ring";

/** Wallet pickers (NEAR Connect, RainbowKit) render outside the dialog; interacting with them must not dismiss it. */
function keepOpenForWalletPopup(event: { preventDefault(): void; detail: { originalEvent: Event } }) {
  const target = event.detail.originalEvent.target as Element | null;
  if (target?.closest?.(".hot-connector-popup, [data-rk]")) event.preventDefault();
}

export function AuthDialog() {
  const { authDialogOpen, authDialogMode, authLinkError, closeAuthDialog, openAuthDialog, signIn, signUp, requestPasswordReset, updatePassword } = useAuth();
  const { connectModalOpen } = useConnectModal();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [walletTab, setWalletTab] = useState<WalletTab>("evm");

  const mode = authDialogMode;
  const needsEmail = mode !== "reset";
  const needsPassword = mode !== "forgot";
  const copy = COPY[mode];

  useEffect(() => {
    setError(authLinkError ? `That link is invalid or has expired (${authLinkError}). Request a new one.` : "");
    setSuccess("");
    setPassword("");
  }, [mode, authDialogOpen, authLinkError]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSuccess("");
    const trimmed = email.trim();
    if ((needsEmail && !trimmed) || (needsPassword && !password)) {
      setError(needsEmail && needsPassword ? "Email and password required." : needsEmail ? "Email required." : "Password required.");
      return;
    }
    if ((mode === "signup" || mode === "reset") && password.length < MIN_PASSWORD) {
      setError(`Password must be at least ${MIN_PASSWORD} characters.`);
      return;
    }
    setLoading(true);
    try {
      if (mode === "signin") {
        const { error: err } = await signIn(trimmed, password);
        if (err) throw err;
        closeAuthDialog();
      } else if (mode === "signup") {
        const { error: err, signedIn } = await signUp(trimmed, password);
        if (err) throw err;
        if (signedIn) closeAuthDialog();
        else setSuccess("Check your email and click the link to confirm your account.");
      } else if (mode === "forgot") {
        const { error: err } = await requestPasswordReset(trimmed);
        if (err) throw err;
        setSuccess("If that email has an account, a reset link is on its way.");
      } else {
        const { error: err } = await updatePassword(password);
        if (err) throw err;
        closeAuthDialog();
      }
    } catch (err: any) {
      setError(friendlyAuthError(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    // While RainbowKit's picker is open the dialog stops trapping focus and pointer events so the picker is usable.
    <Dialog open={authDialogOpen} modal={!connectModalOpen} onOpenChange={(open) => !open && !connectModalOpen && closeAuthDialog()}>
      <DialogContent
        className="gap-5 sm:max-w-[400px]"
        onPointerDownOutside={keepOpenForWalletPopup}
        onFocusOutside={keepOpenForWalletPopup}
        onInteractOutside={keepOpenForWalletPopup}
      >
        <DialogHeader>
          <DialogTitle className="font-display text-foreground">{copy.title}</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">{copy.description}</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {needsEmail && (
            <div>
              <label htmlFor="auth-email" className="mb-1.5 block text-xs font-semibold text-muted-foreground">Email</label>
              <input
                id="auth-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
                className={INPUT_CLASS}
              />
            </div>
          )}
          {needsPassword && (
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label htmlFor="auth-password" className="block text-xs font-semibold text-muted-foreground">
                  {mode === "reset" ? "New password" : "Password"}
                </label>
                {mode === "signin" && (
                  <button type="button" onClick={() => openAuthDialog("forgot")} className={cn(LINK_CLASS, "text-[11px]")}>
                    Forgot password?
                  </button>
                )}
              </div>
              <input
                id="auth-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                className={INPUT_CLASS}
              />
            </div>
          )}
          {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
          {success && <p role="status" className="text-xs text-safe">{success}</p>}
          {mode !== "reset" && (
            <p className="text-[11px] text-muted-foreground">
              {mode === "signin" ? "Don't have an account? " : mode === "signup" ? "Already have an account? " : "Remembered it? "}
              <button type="button" onClick={() => openAuthDialog(mode === "signin" ? "signup" : "signin")} className={LINK_CLASS}>
                {mode === "signin" ? "Create account" : "Sign in"}
              </button>
            </p>
          )}
          <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-end">
            <SecondaryBtn type="button" onClick={closeAuthDialog}>Cancel</SecondaryBtn>
            <button
              type="submit"
              disabled={loading}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-primary-foreground transition-opacity disabled:opacity-50 sm:w-auto"
              style={{ background: colors.gradient }}
            >
              {loading ? (
                <>
                  <Spinner size={14} color="currentColor" />
                  {copy.busy}
                </>
              ) : copy.submit}
            </button>
          </DialogFooter>
        </form>
        {(mode === "signin" || mode === "signup") && (
          <div className="flex flex-col gap-2 border-t border-border pt-4">
            <p className="text-xs font-semibold text-muted-foreground">Or sign in with a wallet</p>
            <div className="chip-scroll flex-wrap sm:overflow-visible" role="tablist" aria-label="Wallet ecosystem">
              {WALLET_TABS.map((eco) => (
                <button
                  key={eco}
                  type="button"
                  role="tab"
                  aria-selected={walletTab === eco}
                  onClick={() => setWalletTab(eco)}
                  className={cn(
                    "min-h-9 shrink-0 rounded-md border px-2.5 py-1.5 text-[11px] font-semibold transition-colors",
                    walletTab === eco
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  {WALLET_TAB_LABEL[eco]}
                </button>
              ))}
            </div>
            <EcosystemWalletConnect ecosystem={walletTab} mode="signin" onSignedIn={closeAuthDialog} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
