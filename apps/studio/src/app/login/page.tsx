import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { AuthCard } from "@/components/AuthCard";
import { currentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { orgSettings } from "@/lib/org";
import { safeNext } from "@/lib/safe-next";
import { ssoConfigured } from "@/lib/sso";
import { signupEnabled } from "@/lib/tenants";
import { loginAction } from "../actions";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; reset?: string; sso_error?: string; password?: string }> }) {
  await connection(); // reads the database: render per request
  const { next, reset, sso_error, password } = await searchParams;
  const back = safeNext(next);
  if (await currentUser()) redirect(back);
  if ((await prisma.user.count()) === 0) redirect("/setup");
  const org = await orgSettings();
  const named = org.name && org.name !== "CourseForge";
  const sso = ssoConfigured(org);
  // With SSO for everyone but owners, the password form is a way back in: tucked behind a link.
  const ownersOnly = sso && org.ssoPasswordSignIn === "owners";
  const showForm = !ownersOnly || password === "1";
  return (
    <AuthCard
      title={named ? `Sign in to ${org.name}` : "Sign in"}
      subtitle={back.startsWith("/oauth/") ? "Sign in to connect an app to CourseForge." : "Welcome back."}
      action={loginAction}
      submit="Sign in"
      hideForm={!showForm}
      before={
        sso && (
          <div className="mb-5">
            {sso_error && (
              <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900">
                {sso_error.slice(0, 400)}
              </p>
            )}
            <a href={`/auth/sso/start?next=${encodeURIComponent(back)}`} className="btn-primary h-11 w-full">
              {org.ssoButtonLabel || "Sign in with SSO"}
            </a>
            {showForm ? (
              <p className="mt-4 flex items-center gap-3 text-[12px] text-ink-3" aria-hidden>
                <span className="h-px flex-1 bg-line" /> or with a password <span className="h-px flex-1 bg-line" />
              </p>
            ) : (
              <p className="mt-4 text-center text-[12.5px] text-ink-3">
                Owner without single sign-on?{" "}
                <Link href={`/login?password=1&next=${encodeURIComponent(back)}`} className="font-semibold text-ink-2 underline underline-offset-2">
                  Sign in with a password
                </Link>
              </p>
            )}
          </div>
        )
      }
      after={
        // Hosted sign-up (TENANT_SIGNUP=1): not while connecting an app, where it would only distract.
        signupEnabled() &&
        !back.startsWith("/oauth/") && (
          <p className="mt-6 text-center text-[13px] text-ink-3">
            Want a CourseForge of your own?{" "}
            <Link href="/signup" className="font-semibold text-ink underline underline-offset-2">
              Sign up
            </Link>
          </p>
        )
      }
    >
      <input type="hidden" name="next" value={back} />
      {reset === "1" && (
        <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          Your password is changed. Sign in with the new one.
        </p>
      )}
      <div>
        <label className="label" htmlFor="email">Email</label>
        <input className="field" id="email" name="email" type="email" autoComplete="email" required autoFocus />
      </div>
      <div>
        <div className="flex items-baseline justify-between">
          <label className="label" htmlFor="password">Password</label>
          <Link href="/forgot" className="text-[12.5px] font-semibold text-ink-2 underline underline-offset-2">
            Forgot password?
          </Link>
        </div>
        <input className="field" id="password" name="password" type="password" autoComplete="current-password" required />
      </div>
    </AuthCard>
  );
}
