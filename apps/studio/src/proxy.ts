import { NextResponse, type NextRequest } from "next/server";

// Cheap gate: no session cookie → sign in. Real verification happens in the
// pages and actions (currentUser/requireUser), never only here.
const PUBLIC = ["/api/lti/", "/login", "/setup", "/api/health", "/review/", "/api/review/", "/api/file-review/", "/api/live/", "/help", "/signup", "/api/internal/", "/forgot", "/reset/", "/s/", "/join", "/api/join/", "/auth/sso/"];

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC.some((p) => pathname.startsWith(p))) return NextResponse.next();
  // Signed export links (from the MCP export_course tool) are verified by the route itself.
  if (/^\/api\/courses\/[^/]+\/(export|live\/[^/]+)$/.test(pathname) && req.nextUrl.searchParams.has("sig")) return NextResponse.next();
  if (!req.cookies.has("cf_session")) return NextResponse.redirect(new URL("/login", req.url));
  // Pages read the path (e.g. to send a member who must change their password to their account page).
  const h = new Headers(req.headers);
  h.set("x-cf-path", pathname);
  return NextResponse.next({ request: { headers: h } });
}

export const config = { matcher: ["/((?!_next/|favicon|icon|fonts/|golden/|assets/|storyline/|api/assets|api/storyline|api/brand/import|api/import|api/sources|api/file-reviews|pdf\\.worker\\.min\\.mjs|mcp|oauth|scim|\\.well-known|demo/).*)"] };
