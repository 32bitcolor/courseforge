import { NextResponse } from "next/server";
import { orgSettings } from "@/lib/org";
import { safeNext } from "@/lib/safe-next";
import { PENDING_COOKIE, beginSignIn, ssoConfig } from "@/lib/sso";
import { PUBLIC_URL } from "@/lib/mcp/server";

// "Sign in with SSO", and the address an identity provider's app tile opens (JumpCloud's "Login URL").
export async function GET(req: Request) {
  const next = safeNext(new URL(req.url).searchParams.get("next") ?? "/");
  const fail = (message: string) => NextResponse.redirect(new URL(`/login?sso_error=${encodeURIComponent(message)}&next=${encodeURIComponent(next)}`, PUBLIC_URL));
  const c = ssoConfig(await orgSettings());
  if (!c) return fail("Single sign-on isn’t set up here.");
  try {
    const { url, cookie } = await beginSignIn(c, next);
    const res = NextResponse.redirect(url);
    res.cookies.set(PENDING_COOKIE, cookie, { httpOnly: true, sameSite: "lax", secure: PUBLIC_URL.startsWith("https:"), path: "/auth/sso", maxAge: 15 * 60 });
    return res;
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Couldn’t reach the sign-in provider.");
  }
}
