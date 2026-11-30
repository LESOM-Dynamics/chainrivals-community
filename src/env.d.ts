declare module "*.css" {}

declare namespace NodeJS {
  interface ProcessEnv {
    readonly NEXT_PUBLIC_SUPABASE_PROJECT_ID: string;
    readonly NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: string;
    readonly NEXT_PUBLIC_SUPABASE_URL: string;
    readonly OPENAI_API_KEY: string;
    readonly OPENAI_MODEL: string;
    readonly AI_FALLBACK_ORDER: string;
    readonly ANTHROPIC_API_KEY: string;
    readonly CLAUDE_MODEL: string;
    readonly GEMINI_API_KEY: string;
    readonly GEMINI_MODEL: string;
    readonly OPENROUTER_API_KEY: string;
    readonly OPENROUTER_MODEL: string;
    readonly APP_URL: string;
    readonly ETHERSCAN_API_KEY: string;
    readonly SUI_MAINNET_RPC_URL: string;
    readonly SUI_TESTNET_RPC_URL: string;
    readonly SOLANA_PROGRAM_INDEXER_URL: string;
    readonly SOLANA_PROGRAM_INDEXER_TOKEN: string;
    readonly STELLAR_CONTRACT_INDEXER_URL: string;
    readonly STELLAR_CONTRACT_INDEXER_TOKEN: string;
    readonly THREAT_INTEL_FEED_URL: string;
    readonly THREAT_INTEL_FEED_TOKEN: string;
    readonly FORTA_API_KEY: string;
    readonly FORTA_BOT_IDS: string;
    readonly THREAT_INTEL_SOURCES_JSON: string;
    readonly THREAT_INTEL_BYOK_ALLOWED_HOSTS: string;
    readonly CONNECTORS_ENCRYPTION_KEY: string;
    readonly CRON_SECRET: string;
    readonly EXA_API_KEY: string;
    readonly TAVILY_API_KEY: string;
    readonly STRIPE_SECRET_KEY: string;
    readonly STRIPE_PRICE_ID: string;
    readonly STRIPE_WEBHOOK_SECRET: string;
    readonly SUPABASE_SERVICE_ROLE_KEY: string;
    readonly WALLET_AUTH_SECRET: string;
    readonly NEXT_PUBLIC_APP_URL: string;
    readonly NEXT_PUBLIC_DEFAULT_EVM_RPC_URL: string;
    readonly NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID: string;
  }
}
