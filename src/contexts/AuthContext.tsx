import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { authLinkOnLoad, supabase } from "@/integrations/supabase/client";

export type AuthDialogMode = "signin" | "signup" | "forgot" | "reset";

/** Where Supabase email links (sign-up confirmation, password reset) send the user back to. */
function emailRedirectUrl(): string | undefined {
  return typeof window === "undefined" ? undefined : window.location.origin;
}

interface AuthContextValue {
  user: User | null;
  session: Session | null;
  loading: boolean;
  isAnonymous: boolean;
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  /** `signedIn` is true when the project does not require email confirmation. */
  signUp: (email: string, password: string) => Promise<{ error: Error | null; signedIn?: boolean }>;
  requestPasswordReset: (email: string) => Promise<{ error: Error | null }>;
  updatePassword: (password: string) => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
  /** Error from an expired or invalid email link the user just followed. */
  authLinkError: string | null;
  authDialogOpen: boolean;
  authDialogMode: AuthDialogMode;
  openAuthDialog: (mode?: AuthDialogMode) => void;
  closeAuthDialog: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [authDialogOpen, setAuthDialogOpen] = useState(false);
  const [authDialogMode, setAuthDialogMode] = useState<AuthDialogMode>("signin");
  const [authLinkError, setAuthLinkError] = useState<string | null>(null);

  useEffect(() => {
    // The client may have handled the email link before this effect subscribed, so act on what it was given.
    if (authLinkOnLoad.error) {
      setAuthLinkError(authLinkOnLoad.error);
      setAuthDialogMode(authLinkOnLoad.type === "recovery" ? "forgot" : "signin");
      setAuthDialogOpen(true);
    } else if (authLinkOnLoad.type === "recovery") {
      setAuthDialogMode("reset");
      setAuthDialogOpen(true);
    }
  }, []);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      setSession(session);
      setUser(session?.user ?? null);
      setLoading(false);
      // Opened from a password-reset email: ask for the new password.
      if (event === "PASSWORD_RECOVERY") {
        setAuthDialogMode("reset");
        setAuthDialogOpen(true);
      }
    });
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setUser(session?.user ?? null);
      setLoading(false);
    });
    return () => subscription.unsubscribe();
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    if (!supabase) return { error: new Error("Auth not configured") };
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error ?? null };
  }, []);

  const signUp = useCallback(async (email: string, password: string) => {
    if (!supabase) return { error: new Error("Auth not configured") };
    const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: emailRedirectUrl() } });
    if (error) return { error };
    // With confirmation on, an existing address comes back as a user with no identities and no email is sent.
    if (!data.session && data.user && data.user.identities?.length === 0) {
      return { error: new Error("An account with this email already exists. Sign in instead.") };
    }
    return { error: null, signedIn: !!data.session };
  }, []);

  const requestPasswordReset = useCallback(async (email: string) => {
    if (!supabase) return { error: new Error("Auth not configured") };
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: emailRedirectUrl() });
    return { error: error ?? null };
  }, []);

  const updatePassword = useCallback(async (password: string) => {
    if (!supabase) return { error: new Error("Auth not configured") };
    const { error } = await supabase.auth.updateUser({ password });
    return { error: error ?? null };
  }, []);

  const signOut = useCallback(async () => {
    if (supabase) await supabase.auth.signOut();
  }, []);

  const openAuthDialog = useCallback((mode: AuthDialogMode = "signin") => {
    setAuthDialogMode(mode);
    setAuthDialogOpen(true);
  }, []);
  const closeAuthDialog = useCallback(() => {
    setAuthDialogOpen(false);
    setAuthLinkError(null);
  }, []);

  const value: AuthContextValue = {
    user,
    session,
    loading,
    isAnonymous: !user,
    signIn,
    signUp,
    requestPasswordReset,
    updatePassword,
    signOut,
    authLinkError,
    authDialogOpen,
    authDialogMode,
    openAuthDialog,
    closeAuthDialog,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

export function useAuthDialog() {
  const ctx = useContext(AuthContext);
  return ctx ? ctx.openAuthDialog : () => {};
}
