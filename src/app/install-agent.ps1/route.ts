import { windowsInstaller } from "@/lib/server/compute/installers";
import { agentDownloads } from "@/lib/server/compute/downloads";

export const runtime = "nodejs";

/** `& ([scriptblock]::Create((irm <app>/install-agent.ps1))) <CODE>` — installs and pairs the agent on Windows. */
export async function GET(request: Request) {
  const server = agentDownloads().serverUrl || new URL(request.url).origin;
  return new Response(windowsInstaller(server), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300" } });
}
