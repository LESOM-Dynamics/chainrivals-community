import type { SandboxFile } from "../types";

export const FOUNDRY_VERSION = process.env.SANDBOX_FOUNDRY_VERSION || "stable";
export const FORGE_STD_REF = process.env.SANDBOX_FORGE_STD_REF || "v1.9.7";
export const HARNESS_PATH = "test/Harness.t.sol";
/** Optional mirror for the pinned forge-std tarball (air-gapped / restricted-egress setups). Must unpack with one top-level dir. */
export const forgeStdUrl = (): string => process.env.SANDBOX_FORGE_STD_URL || "";

/**
 * foundry.toml for untrusted harnesses:
 * ffi off, no filesystem cheatcodes, offline compiles at test time.
 */
export const FOUNDRY_TOML = `[profile.default]
src = "src"
test = "test"
out = "out"
libs = ["lib"]
remappings = ["forge-std/=lib/forge-std/src/"]
ffi = false
fs_permissions = []
offline = true
optimizer = true
optimizer_runs = 200
`;

/** Installs the toolchain (only if missing) and compiles. Runs with setup egress. */
export const SETUP_SH = `#!/usr/bin/env bash
set -euo pipefail
export PATH="$HOME/.foundry/bin:$PATH"
mkdir -p .cr
need() { command -v "$1" >/dev/null 2>&1; }
if ! need tar || ! need curl; then
  if need sudo && need dnf; then sudo dnf install -y -q tar gzip curl >/dev/null || true
  elif need dnf; then dnf install -y -q tar gzip curl >/dev/null || true
  elif need sudo && need apt-get; then sudo apt-get update -qq && sudo apt-get install -y -qq tar gzip curl >/dev/null || true
  elif need apt-get; then apt-get update -qq && apt-get install -y -qq tar gzip curl >/dev/null || true
  fi
fi
# Warm/pooled machines can run several setups at once: serialize toolchain installs.
if need flock; then exec 9>"$HOME/.cr-setup.lock"; flock -w 300 9 || true; fi
if ! need forge; then
  case "$(uname -m)" in x86_64|amd64) ARCH=amd64 ;; aarch64|arm64) ARCH=arm64 ;; *) echo "unsupported arch $(uname -m)" >&2; exit 3 ;; esac
  mkdir -p "$HOME/.foundry/bin"
  curl -fsSL --retry 3 "https://github.com/foundry-rs/foundry/releases/download/\${CR_FOUNDRY_VERSION}/foundry_\${CR_FOUNDRY_VERSION}_linux_\${ARCH}.tar.gz" \\
    | tar -xz -C "$HOME/.foundry/bin" forge
fi
if [ ! -f lib/forge-std/src/Test.sol ]; then
  mkdir -p lib/forge-std
  if [ -n "\${FORGE_STD_DIR:-}" ] && [ -f "\${FORGE_STD_DIR}/src/Test.sol" ]; then
    cp -R "\${FORGE_STD_DIR}/." lib/forge-std/
  else
    curl -fsSL --retry 3 "\${CR_FORGE_STD_URL:-https://codeload.github.com/foundry-rs/forge-std/tar.gz/refs/tags/\${CR_FORGE_STD_REF}}" \\
      | tar -xz -C lib/forge-std --strip-components=1
    # Pooled machines: keep this pinned forge-std for the next run.
    if [ -n "\${FORGE_STD_DIR:-}" ] && [ ! -e "\${FORGE_STD_DIR}" ]; then
      mkdir -p "$(dirname "\${FORGE_STD_DIR}")" && cp -R lib/forge-std "\${FORGE_STD_DIR}.tmp.$$" && mv "\${FORGE_STD_DIR}.tmp.$$" "\${FORGE_STD_DIR}" || rm -rf "\${FORGE_STD_DIR}.tmp.$$"
    fi
  fi
fi
if need flock; then flock -u 9 || true; fi
forge --version | head -n 1
# Offline first (uses pre-installed solc builds); fetch a compiler only if none matches.
if ! forge build --root . > .cr/build.log 2>&1; then
  FOUNDRY_OFFLINE=false forge build --root . > .cr/build.log 2>&1 || { tail -n 60 .cr/build.log; exit 4; }
fi
tail -n 20 .cr/build.log
`;

/** Runs the harness offline (compiled artifacts) against the fork. Never fails the shell. */
export const RUN_SH = `#!/usr/bin/env bash
set -uo pipefail
export PATH="$HOME/.foundry/bin:$PATH"
mkdir -p .cr
FORK_ARGS=()
if [ -n "\${CR_CLI_FORK:-}" ]; then
  FORK_ARGS+=(--fork-url "$CR_FORK_URL")
  if [ -n "\${CR_FORK_BLOCK:-}" ]; then FORK_ARGS+=(--fork-block-number "$CR_FORK_BLOCK"); fi
fi
forge test --root . --match-path ${HARNESS_PATH} "\${FORK_ARGS[@]}" --json -vvv > .cr/result.json 2> .cr/stderr.log
echo $? > .cr/exit
exit 0
`;

export function projectFiles(harnessSource: string): SandboxFile[] {
  return [
    { path: "foundry.toml", content: FOUNDRY_TOML },
    { path: "src/.keep", content: "" },
    { path: HARNESS_PATH, content: harnessSource },
    { path: ".cr/setup.sh", content: SETUP_SH, mode: 0o755 },
    { path: ".cr/run.sh", content: RUN_SH, mode: 0o755 },
  ];
}
