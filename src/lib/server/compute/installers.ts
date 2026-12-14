import { agentDownloads } from "./downloads";

/** Shell installer for macOS and Linux: download the agent, verify its checksum, pair, install the service. */
export function unixInstaller(server: string): string {
  const { base } = agentDownloads();
  return `#!/bin/sh
# ChainRivals Compute agent installer (macOS / Linux).
# Usage: curl -fsSL ${server}/install-agent.sh | sh -s -- <PAIRING-CODE> [--server-mode]
set -eu
SERVER="${server}"
BASE="\${CHAINRIVALS_AGENT_DOWNLOAD_BASE:-${base}}"
CODE="\${1:-}"; [ $# -gt 0 ] && shift
case "$(uname -s)" in Darwin) OS=macos ;; Linux) OS=linux ;; *) echo "Unsupported OS $(uname -s). On Windows use install-agent.ps1." >&2; exit 1 ;; esac
case "$(uname -m)" in x86_64|amd64) ARCH=x64 ;; arm64|aarch64) ARCH=arm64 ;; *) echo "Unsupported CPU $(uname -m)" >&2; exit 1 ;; esac
FILE="chainrivals-agent-$OS-$ARCH"
if [ "$(id -u)" = 0 ]; then DIR=/usr/local/bin; else DIR="$HOME/.local/bin"; fi
mkdir -p "$DIR"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
echo "Downloading $FILE…"
curl -fSL --progress-bar -o "$TMP/$FILE" "$BASE/$FILE"
if curl -fsSL -o "$TMP/SHA256SUMS" "$BASE/SHA256SUMS" 2>/dev/null; then
  WANT=$(grep " $FILE\\$" "$TMP/SHA256SUMS" | cut -d' ' -f1)
  if command -v sha256sum >/dev/null; then GOT=$(sha256sum "$TMP/$FILE" | cut -d' ' -f1); else GOT=$(shasum -a 256 "$TMP/$FILE" | cut -d' ' -f1); fi
  [ -n "$WANT" ] && [ "$WANT" != "$GOT" ] && { echo "Checksum mismatch — not installing." >&2; exit 1; }
fi
install -m 755 "$TMP/$FILE" "$DIR/chainrivals-agent"
# Apple Silicon only runs signed code: give the binary an ad-hoc signature (no Apple ID needed).
if [ "$OS" = macos ] && command -v codesign >/dev/null; then codesign --force --sign - "$DIR/chainrivals-agent" >/dev/null 2>&1 || true; fi
echo "Installed $DIR/chainrivals-agent"
case ":$PATH:" in *":$DIR:"*) ;; *) echo "Add $DIR to your PATH to run chainrivals-agent from any terminal." ;; esac
if [ "$OS" = macos ] && ! command -v limactl >/dev/null; then
  echo "Note: the VM on macOS uses Lima (Apple Virtualization). Install it with: brew install lima"
  echo "      Until then the agent uses Docker Desktop if it is running."
fi
if [ "$OS" = linux ] && [ ! -e /dev/kvm ] && ! command -v docker >/dev/null; then
  echo "Note: this machine has neither KVM (for a VM) nor Docker. Install Docker (and ideally gVisor) or enable virtualization."
fi
"$DIR/chainrivals-agent" doctor || true
if [ -n "$CODE" ]; then
  "$DIR/chainrivals-agent" pair "$CODE" --server "$SERVER" "$@"
else
  echo "Now pair it: $DIR/chainrivals-agent pair <CODE> --server $SERVER"
fi
`;
}

/** PowerShell installer for Windows: download, verify, check WSL 2, pair, install the logon task. */
export function windowsInstaller(server: string): string {
  const { base } = agentDownloads();
  return `# ChainRivals Compute agent installer (Windows).
# Usage (PowerShell): & ([scriptblock]::Create((irm ${server}/install-agent.ps1))) <PAIRING-CODE>
param([string]$Code = "", [switch]$ServerMode)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$Server = "${server}"
$Base = if ($env:CHAINRIVALS_AGENT_DOWNLOAD_BASE) { $env:CHAINRIVALS_AGENT_DOWNLOAD_BASE } else { "${base}" }
$File = "chainrivals-agent-windows-x64.exe"
$Dir = Join-Path $env:LOCALAPPDATA "ChainRivals\\bin"
New-Item -ItemType Directory -Force -Path $Dir | Out-Null
$Exe = Join-Path $Dir "chainrivals-agent.exe"
Write-Host "Downloading $File..."
$Tmp = Join-Path $env:TEMP $File
Invoke-WebRequest -UseBasicParsing -Uri "$Base/$File" -OutFile $Tmp
try {
  $Sums = (Invoke-WebRequest -UseBasicParsing -Uri "$Base/SHA256SUMS").Content
  $Want = ($Sums -split "\`n" | Where-Object { $_ -match " $File$" } | ForEach-Object { ($_ -split " ")[0] })
  $Got = (Get-FileHash -Algorithm SHA256 $Tmp).Hash.ToLower()
  if ($Want -and $Want.Trim() -ne $Got) { throw "Checksum mismatch - not installing." }
} catch [System.Net.WebException] { }
Get-Process chainrivals-agent -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Move-Item -Force $Tmp $Exe
$UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not ($UserPath -split ";" | Where-Object { $_ -eq $Dir })) {
  [Environment]::SetEnvironmentVariable("Path", "$UserPath;$Dir", "User")
  $env:Path = "$env:Path;$Dir"
}
Write-Host "Installed $Exe"
& wsl.exe --status *> $null
if ($LASTEXITCODE -ne 0) {
  Write-Host ""
  Write-Host "WSL 2 is needed for the VM. In an Administrator PowerShell run:" -ForegroundColor Yellow
  Write-Host "    wsl --install --no-distribution" -ForegroundColor Yellow
  Write-Host "then restart Windows. The agent will create its own locked-down Ubuntu VM." -ForegroundColor Yellow
}
& $Exe doctor
if ($Code) {
  $Args = @("pair", $Code, "--server", $Server)
  if ($ServerMode) { $Args += "--server-mode" }
  & $Exe @Args
} else {
  Write-Host "Now pair it: chainrivals-agent pair <CODE> --server $Server"
}
`;
}
