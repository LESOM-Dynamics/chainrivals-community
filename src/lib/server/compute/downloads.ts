/**
 * Where the app links agent downloads: release assets built by .github/workflows/compute-agent.yml.
 * The agent is open source and the same in every edition, so it is published once, from the public
 * repository (agent-v* tags on LESOM-Dynamics/chainrivals-community); Cloud downloads from there too.
 */
export function agentDownloads() {
  const base = (process.env.COMPUTE_AGENT_DOWNLOAD_BASE || "https://github.com/LESOM-Dynamics/chainrivals-community/releases/latest/download").replace(/\/+$/, "");
  const appUrl = (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/+$/, "");
  return {
    base,
    serverUrl: appUrl || null,
    files: {
      "windows-x64": `${base}/chainrivals-agent-windows-x64.exe`,
      "macos-arm64": `${base}/chainrivals-agent-macos-arm64`,
      "macos-x64": `${base}/chainrivals-agent-macos-x64`,
      "linux-x64": `${base}/chainrivals-agent-linux-x64`,
      "linux-arm64": `${base}/chainrivals-agent-linux-arm64`,
    },
    installScripts: appUrl ? { unix: `${appUrl}/install-agent.sh`, windows: `${appUrl}/install-agent.ps1` } : null,
  };
}
