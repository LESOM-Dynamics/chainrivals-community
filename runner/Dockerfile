# ChainRivals Runner — sandbox service for Security Lab / Investigator (AGPL-3.0)
# Railway: deploy this folder (railway.json) · Fly/Render/VPS: docker build + run
#   docker build -t chainrivals/runner runner/
#   docker run -e RUNNER_TOKEN=<32+ chars> -p 8787:8787 chainrivals/runner
FROM ghcr.io/foundry-rs/foundry:stable AS foundry

FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git iptables \
 && rm -rf /var/lib/apt/lists/*
COPY --from=foundry /usr/local/bin/forge /usr/local/bin/cast /usr/local/bin/anvil /usr/local/bin/

# forge-std baked in so runs need no GitHub access.
ARG FORGE_STD_REF=v1.9.7
RUN mkdir -p /opt/forge-std \
 && curl -fsSL "https://codeload.github.com/foundry-rs/forge-std/tar.gz/refs/tags/${FORGE_STD_REF}" | tar -xz -C /opt/forge-std --strip-components=1

# Common solc builds baked in (each sandbox gets a private copy); others download on demand.
ARG SOLC_VERSIONS="0.8.30 0.8.28 0.8.26 0.8.24 0.8.20"
RUN for v in $SOLC_VERSIONS; do \
      mkdir -p /opt/svm/$v \
      && curl -fsSL -o /opt/svm/$v/solc-$v "https://github.com/ethereum/solidity/releases/download/v$v/solc-static-linux" \
      && chmod 755 /opt/svm/$v/solc-$v; \
    done

WORKDIR /app
COPY server.mjs ./
ENV NODE_ENV=production \
    PORT=8787 \
    SANDBOX_ROOT=/sandboxes \
    FORGE_STD_DIR=/opt/forge-std \
    SVM_SEED_DIR=/opt/svm
# Runs as root inside the container ONLY to drop each sandbox to its own unprivileged uid
# (and, with NET_ADMIN, to enforce per-sandbox egress). Commands never run as root.
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD curl -fsS http://127.0.0.1:${PORT}/v1/health || exit 1
CMD ["node", "server.mjs"]
