import { createHash, randomBytes } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { absoluteUrl } from "./siteUrl";

export function newToken(): string {
  return randomBytes(24).toString("hex");
}

function fromAddress(): string {
  return process.env.BRIEFS_FROM_EMAIL || "Signal <noreply@chainrivals.app>";
}

async function sendViaResend(to: string, subject: string, html: string, text: string) {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    console.info("[briefs-mail] RESEND_API_KEY unset; skipping send.", { to, subject, text });
    return { ok: true as const, skipped: true };
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: fromAddress(),
      to: [to],
      subject,
      html,
      text,
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    return { ok: false as const, error: `Resend failed (${res.status}): ${body.slice(0, 200)}` };
  }
  return { ok: true as const, skipped: false };
}

export async function startSubscription(
  emailRaw: string,
  source?: string,
): Promise<{ ok: true; pending: boolean } | { ok: false; error: string; status?: number }> {
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: "Database unavailable.", status: 503 };

  const email = emailRaw.trim().toLowerCase();
  const confirm_token = newToken();
  const unsubscribe_token = newToken();

  const { data: existing } = await admin
    .from("briefs_subscribers")
    .select("*")
    .ilike("email", email)
    .maybeSingle();

  if (existing?.status === "active") {
    return { ok: true, pending: false };
  }

  if (existing) {
    const { error } = await admin
      .from("briefs_subscribers")
      .update({
        status: "pending",
        confirm_token,
        unsubscribe_token: existing.unsubscribe_token || unsubscribe_token,
        source: source || existing.source,
      })
      .eq("id", existing.id);
    if (error) return { ok: false, error: error.message, status: 500 };
  } else {
    const { error } = await admin.from("briefs_subscribers").insert({
      email,
      status: "pending",
      confirm_token,
      unsubscribe_token,
      source: source || "briefs",
    });
    if (error) return { ok: false, error: error.message, status: 500 };
  }

  const confirmUrl = absoluteUrl(`/briefs/confirm?token=${confirm_token}`);
  const subject = "Confirm your ChainRivals Signal subscription";
  const text = `Confirm your subscription to ChainRivals Signal:\n\n${confirmUrl}\n\nIf you did not request this, ignore this email.`;
  const html = `<p>Confirm your subscription to <strong>ChainRivals Signal</strong>.</p><p><a href="${confirmUrl}">Confirm email</a></p><p style="color:#666;font-size:12px">If you did not request this, ignore this email.</p>`;
  const sent = await sendViaResend(email, subject, html, text);
  if (!sent.ok) return { ok: false, error: sent.error, status: 502 };
  return { ok: true, pending: true };
}

export async function confirmSubscription(
  token: string,
): Promise<{ ok: true } | { ok: false; error: string; status?: number }> {
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: "Database unavailable.", status: 503 };
  const { data, error } = await admin
    .from("briefs_subscribers")
    .select("id, status")
    .eq("confirm_token", token)
    .maybeSingle();
  if (error) return { ok: false, error: error.message, status: 503 };
  if (!data) return { ok: false, error: "Invalid or expired confirmation link.", status: 404 };
  if (data.status === "active") return { ok: true };
  const { error: upErr } = await admin
    .from("briefs_subscribers")
    .update({
      status: "active",
      confirmed_at: new Date().toISOString(),
      confirm_token: null,
    })
    .eq("id", data.id);
  if (upErr) return { ok: false, error: upErr.message, status: 500 };
  return { ok: true };
}

export async function unsubscribeByToken(
  token: string,
): Promise<{ ok: true } | { ok: false; error: string; status?: number }> {
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: "Database unavailable.", status: 503 };
  const { data, error } = await admin
    .from("briefs_subscribers")
    .select("id")
    .eq("unsubscribe_token", token)
    .maybeSingle();
  if (error) return { ok: false, error: error.message, status: 503 };
  if (!data) return { ok: false, error: "Invalid unsubscribe link.", status: 404 };
  const { error: upErr } = await admin
    .from("briefs_subscribers")
    .update({ status: "unsubscribed", confirm_token: null })
    .eq("id", data.id);
  if (upErr) return { ok: false, error: upErr.message, status: 500 };
  return { ok: true };
}

/** Stable short hash for rate-limit keys (not for auth). */
export function emailHash(email: string): string {
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex").slice(0, 16);
}
