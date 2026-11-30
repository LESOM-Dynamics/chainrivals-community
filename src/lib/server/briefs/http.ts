import { NextResponse } from "next/server";
import type { ResultErr } from "./queries";

export function briefsErrorResponse(err: ResultErr) {
  return NextResponse.json({ error: err.error }, { status: err.status || 500 });
}
