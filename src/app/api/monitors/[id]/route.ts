import { NextResponse } from "next/server";
import { identifyCaller } from "@/lib/server/usage";
import { removeMonitor } from "@/lib/server/monitors";

export const runtime = "nodejs";

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const caller = await identifyCaller(request);
  if (!caller.userId) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const removed = await removeMonitor(caller.userId, id);
  if (!removed) return NextResponse.json({ error: "Monitor not found." }, { status: 404 });
  return NextResponse.json({ removed: true });
}
