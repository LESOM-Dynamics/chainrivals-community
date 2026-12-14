#!/usr/bin/env bash
# End-to-end sandbox suite: local Anvil chain + vulnerable contracts + ChainRivals Runner,
# then real forge runs through the runner and the read-only RPC relay.
# Needs: forge, anvil, cast (foundryup), node 22, bun deps installed.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
chmod 755 "$WORK"   # sandboxes run as other uids when the runner is root; they must read the seeds
RPC=http://127.0.0.1:8547
TOKEN="e2e-runner-token-$(openssl rand -hex 8)"
cleanup() { kill "${ANVIL_PID:-}" "${RUNNER_PID:-}" 2>/dev/null || true; rm -rf "$WORK"; }
trap cleanup EXIT

anvil --port 8547 --chain-id 1 --silent & ANVIL_PID=$!
for _ in $(seq 1 30); do cast chain-id --rpc-url $RPC >/dev/null 2>&1 && break; sleep 0.5; done

mkdir -p "$WORK/victims/src" && cd "$WORK/victims"
printf '[profile.default]\nsrc = "src"\n' > foundry.toml
cat > src/Victims.sol <<'SOL'
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
contract LeakyVault {
    address public owner;
    constructor() payable { owner = msg.sender; }
    function setOwner(address n) external { owner = n; }
    function withdrawAll() external { payable(msg.sender).transfer(address(this).balance); }
    receive() external payable {}
}
contract SafeVault {
    address public owner;
    constructor() payable { owner = msg.sender; }
    function setOwner(address n) external { require(msg.sender == owner, "not owner"); owner = n; }
}
contract MockUSD {
    mapping(address => uint256) public balanceOf;
    function mint(address to, uint256 a) external { balanceOf[to] += a; }
    function transfer(address to, uint256 a) external returns (bool) { balanceOf[msg.sender] -= a; balanceOf[to] += a; return true; }
}
contract LeakyPool {
    MockUSD public token;
    constructor(MockUSD t) { token = t; }
    function sweep() external { token.transfer(msg.sender, token.balanceOf(address(this))); }
}
SOL
forge build -q
M="test test test test test test test test test test test junk"
PK=$(cast wallet private-key "$M" 0); PK2=$(cast wallet private-key "$M" 1)
# forge/cast may print status lines before the (pretty-printed) JSON object.
jget() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const i=s.indexOf("{");if(i<0){console.error(s);process.exit(1)}console.log(JSON.parse(s.slice(i))[process.argv[1]])})' "$1"; }
addr() { forge create "$@" --rpc-url $RPC --private-key $PK --broadcast --json | jget deployedTo; }
txh() { cast send "$@" --rpc-url $RPC --json | jget transactionHash; }
export CR_E2E_LEAKY=$(addr src/Victims.sol:LeakyVault --value 5ether)
export CR_E2E_SAFE=$(addr src/Victims.sol:SafeVault --value 5ether)
export CR_E2E_TOKEN=$(addr src/Victims.sol:MockUSD)
# --constructor-args is variadic, so it must come last.
export CR_E2E_POOL=$(forge create src/Victims.sol:LeakyPool --rpc-url $RPC --private-key $PK --broadcast --json --constructor-args $CR_E2E_TOKEN | jget deployedTo)
cast send $CR_E2E_TOKEN "mint(address,uint256)" $CR_E2E_POOL 1000000000 --rpc-url $RPC --private-key $PK >/dev/null
export CR_E2E_TX=$(txh $CR_E2E_LEAKY "withdrawAll()" --private-key $PK2)
export CR_E2E_TX2=$(txh $CR_E2E_POOL "sweep()" --private-key $PK2)
cast send $CR_E2E_LEAKY --value 3ether --rpc-url $RPC --private-key $PK >/dev/null
export CR_E2E_EOA2=$(cast wallet address $PK2)

# Runner: forge-std + solc seeded like the runner image.
mkdir -p "$WORK/forge-std" "$WORK/svm" "$WORK/sbx"
cp -R "$WORK/victims/lib/forge-std/." "$WORK/forge-std/" 2>/dev/null || git clone -q --depth 1 --branch v1.9.7 https://github.com/foundry-rs/forge-std "$WORK/forge-std"
[ -d "$HOME/.svm" ] && cp -R "$HOME/.svm/." "$WORK/svm/" || true
chmod -R a+rX "$WORK/forge-std" "$WORK/svm"
cd "$ROOT"
RUNNER_TOKEN=$TOKEN PORT=8787 SANDBOX_ROOT="$WORK/sbx" FORGE_STD_DIR="$WORK/forge-std" SVM_SEED_DIR="$WORK/svm" node runner/server.mjs & RUNNER_PID=$!
for _ in $(seq 1 30); do curl -fs http://127.0.0.1:8787/v1/health >/dev/null && break; sleep 0.5; done

export CR_SANDBOX_E2E=1 CR_E2E_RUNNER_TOKEN=$TOKEN CR_E2E_UPSTREAM=$RPC
TARGETS="src/lib/server/sandbox"
[ -d src/ee ] && TARGETS="$TARGETS src/ee"
npx vitest run ${E2E_ONLY:-$TARGETS}
