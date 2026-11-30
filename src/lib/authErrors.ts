/** Supabase's raw auth messages are terse; reword the ones users actually hit. */
export function friendlyAuthError(err: { message?: string; code?: string } | null | undefined): string {
  const message = err?.message || "";
  const code = err?.code || "";
  if (code === "invalid_credentials" || /invalid login credentials/i.test(message)) return "Incorrect email or password.";
  if (code === "email_not_confirmed" || /email not confirmed/i.test(message)) return "Confirm your email first. Check your inbox for the link we sent.";
  if (code === "user_already_exists" || /already registered/i.test(message)) return "An account with this email already exists. Sign in instead.";
  if (code === "over_email_send_rate_limit" || /rate limit/i.test(message)) return "Too many emails sent. Wait a minute and try again.";
  if (code === "same_password") return "Choose a password different from your current one.";
  if (/failed to fetch|network/i.test(message)) return "Could not reach the sign-in service. Check your connection.";
  return message || "Something went wrong.";
}
