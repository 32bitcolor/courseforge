import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { audit } from "@/lib/audit";
import { startSession } from "@/lib/auth";
import { PUBLIC_URL } from "@/lib/mcp/server";
import { orgSettings } from "@/lib/org";
import { PENDING_COOKIE, SignInRefused, accountFor, finishSignIn, openPending, ssoConfig } from "@/lib/sso";

// The identity provider sends the browser back here with a one-time code.
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const jar = await cookies();
  const pending = openPending(jar.get(PENDING_COOKIE)?.value);
  jar.delete({ name: PENDING_COOKIE, path: "/auth/sso" });
  const fail = async (message: string, email?: string) => {
    await audit(null, "auth.sso-failed", { type: "user", label: email }, { reason: message });
    return NextResponse.redirect(new URL(`/login?sso_error=${encodeURIComponent(message)}`, PUBLIC_URL));
  };

  const org = await orgSettings();
  const c = ssoConfig(org);
  if (!c) return fail("Single sign-on isn’t set up here.");
  if (sp.get("error")) return fail(`The sign-in provider didn’t sign you in (${sp.get("error_description") || sp.get("error")}).`);
  // No attempt in progress: a sign-in that started at the provider (an app tile) lands here without one. Start ours.
  if (!pending) return NextResponse.redirect(new URL("/auth/sso/start", PUBLIC_URL));
  if (sp.get("state") !== pending.state) return fail("That sign-in took too long or started in another browser. Try again.");
  const code = sp.get("code");
  if (!code) return fail("The provider’s reply had no sign-in code.");

  let user, email: string | undefined;
  try {
    const id = await finishSignIn(c, code, pending);
    email = id.email;
    user = await accountFor(id, c, org);
  } catch (e) {
    return fail(e instanceof SignInRefused ? e.message : `Couldn’t finish signing in: ${e instanceof Error ? e.message : "unknown error"}`, email);
  }
  await startSession(user.id);
  await audit(user, "auth.sign-in", { type: "user", id: user.id, label: user.email }, { via: "sso" });
  return NextResponse.redirect(new URL(pending.next, PUBLIC_URL));
}
