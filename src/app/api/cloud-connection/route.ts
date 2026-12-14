import { NextResponse } from "next/server";
import { identifyCaller } from "@/lib/server/usage";
import { isCloudEdition } from "@/lib/edition";
import { CloudLinkError, LINK_TOKEN_RE, cloudWorkspaceInfo, deleteCloudConnection, getCloudConnection, saveCloudConnection } from "@/lib/server/cloudConnection/client";
import { burstGuard } from "@/lib/server/rateLimit";

export const runtime = "nodejs";

/**
 * Cloud Link, self-hosted side. GET: is this install linked, to which workspace and plan.
 * PUT { cloudUrl, token }: link it (instance admins, CHAINRIVALS_ADMIN_EMAILS). DELETE: unlink.
 */
export async function GET(request: Request) {
  if (isCloudEdition()) return NextResponse.json({ error: "Not available in ChainRivals Cloud." }, { status: 404 });
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const conn = await getCloudConnection();
  const base = { canManage: caller.platformAdmin, adminsConfigured: Boolean(process.env.CHAINRIVALS_ADMIN_EMAILS?.trim()) };
  if (!conn) return NextResponse.json({ ...base, linked: false });
  try {
    const info = await cloudWorkspaceInfo(conn, { fresh: new URL(request.url).searchParams.has("fresh") });
    return NextResponse.json({ ...base, linked: true, source: conn.source, cloudUrl: conn.url, ...info });
  } catch (e) {
    return NextResponse.json({ ...base, linked: true, source: conn.source, cloudUrl: conn.url, error: (e as Error).message });
  }
}

export async function PUT(request: Request) {
  if (isCloudEdition()) return NextResponse.json({ error: "Not available in ChainRivals Cloud." }, { status: 404 });
  const limited = burstGuard(request, "cloud-connection", 10);
  if (limited) return limited;
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  if (!caller.platformAdmin) {
    return NextResponse.json({ error: "Only this install's admins can link it (list their emails in CHAINRIVALS_ADMIN_EMAILS), or set CHAINRIVALS_CLOUD_LINK_TOKEN." }, { status: 403 });
  }
  if (process.env.CHAINRIVALS_CLOUD_LINK_TOKEN) return NextResponse.json({ error: "This install is linked with CHAINRIVALS_CLOUD_LINK_TOKEN; change it there." }, { status: 409 });
  let body: { cloudUrl?: string; token?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const token = String(body.token || "").trim();
  if (!LINK_TOKEN_RE.test(token)) return NextResponse.json({ error: "Paste the crl_… token from ChainRivals Cloud → Compute → Cloud Link." }, { status: 400 });
  let url: URL;
  try {
    url = new URL(String(body.cloudUrl || "").trim());
  } catch {
    return NextResponse.json({ error: "Enter the ChainRivals Cloud address, e.g. https://app.chainrivals.xyz." }, { status: 400 });
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return NextResponse.json({ error: "The Cloud address must use https." }, { status: 400 });
  // Check the token against Cloud before storing it.
  try {
    const info = await cloudWorkspaceInfo({ url: url.origin, token, source: "database" }, { fresh: true });
    await saveCloudConnection(url.origin, token, caller.userId);
    return NextResponse.json({ linked: true, cloudUrl: url.origin, ...info });
  } catch (e) {
    const status = e instanceof CloudLinkError ? (e.status === 401 ? 400 : e.status) : 500;
    return NextResponse.json({ error: (e as Error).message }, { status });
  }
}

export async function DELETE(request: Request) {
  if (isCloudEdition()) return NextResponse.json({ error: "Not available in ChainRivals Cloud." }, { status: 404 });
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  if (!caller.platformAdmin) return NextResponse.json({ error: "Only this install's admins can unlink it." }, { status: 403 });
  await deleteCloudConnection();
  return NextResponse.json({ linked: false });
}
