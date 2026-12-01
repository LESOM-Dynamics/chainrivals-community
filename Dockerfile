# ChainRivals WatchTower — self-hosted Community edition
#   docker build -t chainrivals/watchtower .
#   docker run --env-file .env -p 8080:8080 chainrivals/watchtower
# NEXT_PUBLIC_* values are inlined at build time, so pass them as build args.

FROM oven/bun:1 AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

FROM oven/bun:1 AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ARG NEXT_PUBLIC_CHAINRIVALS_EDITION=community
ARG NEXT_PUBLIC_CHAINRIVALS_CLOUD_URL=
ARG NEXT_PUBLIC_INVESTIGATOR_SALES_URL=
ARG NEXT_PUBLIC_SUPABASE_URL=
ARG NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
ARG NEXT_PUBLIC_SUPABASE_PROJECT_ID=
ARG NEXT_PUBLIC_APP_URL=http://localhost:8080
ARG NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID=
ARG NEXT_PUBLIC_DEFAULT_EVM_RPC_URL=
ENV NEXT_TELEMETRY_DISABLED=1 \
    NEXT_OUTPUT=standalone \
    NEXT_PUBLIC_CHAINRIVALS_EDITION=$NEXT_PUBLIC_CHAINRIVALS_EDITION \
    NEXT_PUBLIC_CHAINRIVALS_CLOUD_URL=$NEXT_PUBLIC_CHAINRIVALS_CLOUD_URL \
    NEXT_PUBLIC_INVESTIGATOR_SALES_URL=$NEXT_PUBLIC_INVESTIGATOR_SALES_URL \
    NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY \
    NEXT_PUBLIC_SUPABASE_PROJECT_ID=$NEXT_PUBLIC_SUPABASE_PROJECT_ID \
    NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL \
    NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID=$NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID \
    NEXT_PUBLIC_DEFAULT_EVM_RPC_URL=$NEXT_PUBLIC_DEFAULT_EVM_RPC_URL
RUN bunx next build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=8080 HOSTNAME=0.0.0.0 CHAINRIVALS_DEPLOY=docker
RUN addgroup -S chainrivals && adduser -S chainrivals -G chainrivals
COPY --from=build --chown=chainrivals:chainrivals /app/.next/standalone ./
COPY --from=build --chown=chainrivals:chainrivals /app/.next/static ./.next/static
COPY --from=build --chown=chainrivals:chainrivals /app/public ./public
USER chainrivals
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/api/health >/dev/null 2>&1 || exit 1
CMD ["node", "server.js"]
