import { unixInstaller } from "@/lib/server/compute/installers";
import { agentDownloads } from "@/lib/server/compute/downloads";

export const runtime = "nodejs";

/** `curl -fsSL <app>/install-agent.sh | sh -s -- <CODE>` — installs and pairs the ChainRivals Compute agent. */
export async function GET(request: Request) {
  const server = agentDownloads().serverUrl || new URL(request.url).origin;
  return new Response(unixInstaller(server), { headers: { "content-type": "text/x-shellscript; charset=utf-8", "cache-control": "public, max-age=300" } });
}
