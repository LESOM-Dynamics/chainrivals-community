import type { ConnectorAdapter, ConnectorCredentials, HealthResult } from "../types";

export const stripeAdapter: ConnectorAdapter = {
  manifest: {
    id: "stripe",
    name: "Stripe",
    tagline: "Pro billing checkout, customer portal, and webhooks",
    description:
      "Connect Stripe so ChainRivals can run Pro upgrades. You can also configure STRIPE_SECRET_KEY, STRIPE_PRICE_ID, and STRIPE_WEBHOOK_SECRET via environment variables; a Marketplace connection takes precedence when healthy.",
    category: "billing",
    icon: "CreditCard",
    publisher: "ChainRivals",
    authKind: "api_key",
    scope: "system",
    featured: true,
    capabilities: [
      { id: "billing.checkout", label: "Create checkout sessions", description: "Start Pro subscription checkouts" },
      { id: "billing.portal", label: "Open customer portal", description: "Manage subscriptions" },
      { id: "billing.webhook", label: "Receive billing webhooks", description: "Sync subscription status" },
    ],
    compatibleModules: ["billing", "platform"],
    setupHints: [
      "Create a Product + recurring Price in Stripe Dashboard.",
      "Add a webhook endpoint pointing to /api/billing/webhook for checkout.session.completed and customer.subscription.*",
    ],
    docsUrl: "https://stripe.com/docs/webhooks",
    credentialFields: [
      { key: "secret_key", label: "Secret key", type: "password", required: true, placeholder: "sk_live_… or rk_live_…" },
      { key: "price_id", label: "Price ID", type: "text", required: true, placeholder: "price_…" },
      { key: "webhook_secret", label: "Webhook signing secret", type: "password", required: true, placeholder: "whsec_…" },
    ],
  },
  validateConfig(_config, credentials) {
    if (!/^(sk|rk)_(live|test)_/.test(credentials.secret_key || "")) return "Use a secret key (sk_…) or restricted key (rk_…).";
    if (!credentials.price_id?.startsWith("price_")) return "Price ID must start with price_.";
    if (!credentials.webhook_secret?.startsWith("whsec_")) return "Webhook secret must start with whsec_.";
    return null;
  },
  async healthCheck(credentials: ConnectorCredentials): Promise<HealthResult> {
    try {
      if (!credentials.price_id || !credentials.webhook_secret) {
        return { ok: false, health: "degraded", message: "Price ID and webhook secret are required." };
      }
      // Reading the price proves the key works, the price exists in the same mode, and it can be sold.
      const response = await fetch(`https://api.stripe.com/v1/prices/${encodeURIComponent(credentials.price_id)}`, {
        headers: { Authorization: `Bearer ${credentials.secret_key}` },
        signal: AbortSignal.timeout(12_000),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const msg = data?.error?.message || `HTTP ${response.status}`;
        return {
          ok: false,
          health: "error",
          message: response.status === 404 ? `Price not found with this key (${msg}). Test-mode keys only see test-mode prices.` : msg,
        };
      }
      if (data.active === false) return { ok: false, health: "degraded", message: "That price is archived in Stripe; checkout will fail." };
      if (!data.recurring) return { ok: false, health: "degraded", message: "That price is one-time; subscriptions need a recurring price." };
      return { ok: true, health: "healthy", message: `Stripe ${data.livemode ? "live" : "test"} price ${data.id} ready (${data.recurring.interval}ly).` };
    } catch (error: any) {
      return { ok: false, health: "error", message: error?.message || "Stripe health check failed." };
    }
  },
};
