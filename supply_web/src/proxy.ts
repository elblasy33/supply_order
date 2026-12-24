import { NextResponse, type NextRequest } from "next/server";

/**
 * PUBLIC_URL (https://…): whoever reaches the server directly, unencrypted, is sent to the secure address, so
 * passwords never travel in the clear. The proxy in front says how the browser came (x-forwarded-proto).
 */
export function proxy(request: NextRequest) {
  const target = process.env.PUBLIC_URL;
  if (!target?.startsWith("https://")) return NextResponse.next();
  const host = (request.headers.get("host") ?? "").replace(/:\d+$/, "");
  const proto = (request.headers.get("x-forwarded-proto") ?? "http").split(",")[0].trim();
  if (proto === "https" || host === "localhost" || host === "127.0.0.1") return NextResponse.next(); // the container's health check
  return NextResponse.redirect(new URL(request.nextUrl.pathname + request.nextUrl.search, target), 307);
}
