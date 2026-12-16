import { NextResponse } from "next/server";

/**
 * Any /api path without a route answers in JSON, like the rest of the API, instead of the
 * site's HTML 404 page. Matches only when no specific route does.
 */
function notFound(request: Request) {
  const path = new URL(request.url).pathname;
  return NextResponse.json({ error: { code: "not_found", message: `No API route at ${path}.` } }, { status: 404 });
}

export const GET = notFound;
export const POST = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
