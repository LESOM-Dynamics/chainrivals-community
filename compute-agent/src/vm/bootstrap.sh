#!/usr/bin/env bash
# ChainRivals Compute — prepares a fresh Ubuntu/Debian VM to run the ChainRivals Runner.
# Run as root inside the VM by chainrivals-agent (WSL2 distro, Lima instance). Idempotent.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
MARK=/opt/chainrivals/.provisioned-v1
FORGE_STD_REF="${FORGE_STD_REF:-v1.9.7}"
SOLC_VERSIONS="${SOLC_VERSIONS:-0.8.30 0.8.28 0.8.26 0.8.24 0.8.20}"
if [ -f "$MARK" ]; then echo "already provisioned"; exit 0; fi

case "$(uname -m)" in
  x86_64|amd64) NODE_ARCH=x64; FOUNDRY_ARCH=amd64 ;;
  aarch64|arm64) NODE_ARCH=arm64; FOUNDRY_ARCH=arm64 ;;
  *) echo "unsupported architecture $(uname -m)"; exit 1 ;;
esac

echo "==> packages"
apt-get update -qq
apt-get install -y -qq --no-install-recommends ca-certificates curl git iptables xz-utils tar bash procps >/dev/null

echo "==> node 22"
if ! command -v node >/dev/null || ! node -v | grep -q '^v2[2-9]'; then
  NODE_TGZ=$(curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | awk '{print $2}' | grep "linux-${NODE_ARCH}.tar.xz$" | head -1)
  curl -fsSL "https://nodejs.org/dist/latest-v22.x/${NODE_TGZ}" | tar -xJ -C /usr/local --strip-components=1
fi
node -v

echo "==> foundry"
if ! command -v forge >/dev/null; then
  curl -fsSL "https://github.com/foundry-rs/foundry/releases/download/stable/foundry_stable_linux_${FOUNDRY_ARCH}.tar.gz" | tar -xz -C /usr/local/bin forge cast anvil
fi
forge --version | head -1

echo "==> forge-std ${FORGE_STD_REF}"
if [ ! -f /opt/forge-std/src/Test.sol ]; then
  mkdir -p /opt/forge-std
  curl -fsSL "https://codeload.github.com/foundry-rs/forge-std/tar.gz/refs/tags/${FORGE_STD_REF}" | tar -xz -C /opt/forge-std --strip-components=1
fi

echo "==> solc builds"
for v in $SOLC_VERSIONS; do
  if [ ! -x "/opt/svm/$v/solc-$v" ]; then
    mkdir -p "/opt/svm/$v"
    if [ "$NODE_ARCH" = "x64" ]; then
      curl -fsSL -o "/opt/svm/$v/solc-$v" "https://github.com/ethereum/solidity/releases/download/v$v/solc-static-linux" || true
    else
      curl -fsSL -o "/opt/svm/$v/solc-$v" "https://binaries.soliditylang.org/linux-arm64/solc-linux-arm64-v$v" 2>/dev/null || true
    fi
    [ -s "/opt/svm/$v/solc-$v" ] && chmod 755 "/opt/svm/$v/solc-$v" || rm -rf "/opt/svm/$v"
  fi
done

mkdir -p /opt/chainrivals/runner /var/lib/chainrivals/sandboxes
chmod 711 /var/lib/chainrivals/sandboxes
touch "$MARK"
echo "==> provisioned"
