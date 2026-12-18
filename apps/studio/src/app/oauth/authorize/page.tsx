import { Bot, Check, ShieldCheck } from "lucide-react";
import { redirect } from "next/navigation";
import { Logo } from "@/components/AuthCard";
import { currentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { approveAction, denyAction } from "./actions";

export const metadata = { title: "Connect an app" };

type Q = Record<string, string | undefined>;

function Problem({ message }: { message: string }) {
  return (
    <main className="grid min-h-screen place-items-center px-4 text-center">
      <div className="max-w-sm">
        <h1 className="text-xl font-bold tracking-tight">Can’t connect this app</h1>
        <p className="mt-2 text-sm text-ink-2">{message}</p>
      </div>
    </main>
  );
}

/** OAuth consent: an MCP host (Claude, ChatGPT…) asks to act as the signed-in user. */
export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const client = q.client_id ? await prisma.oAuthClient.findUnique({ where: { id: q.client_id } }) : null;
  if (!client) return <Problem message="This app isn’t registered with CourseForge. Try connecting again from the app." />;
  if (!q.redirect_uri || !client.redirectUris.includes(q.redirect_uri)) return <Problem message="The app’s return address doesn’t match its registration." />;
  if (q.response_type !== "code") return <Problem message="Unsupported response_type (expected “code”)." />;
  // PKCE (S256) is required of public clients; clients with a secret (an MCP gateway an owner added) may skip it.
  if (q.code_challenge ? q.code_challenge_method !== "S256" : !client.secretHash) return <Problem message="This app must use PKCE (S256)." />;

  const user = await currentUser();
  if (!user) {
    const here = `/oauth/authorize?${new URLSearchParams(q as Record<string, string>).toString()}`;
    redirect(`/login?next=${encodeURIComponent(here)}`);
  }

  const hidden = ["client_id", "redirect_uri", "state", "code_challenge"].map((k) => <input key={k} type="hidden" name={k} value={q[k] ?? ""} />);
  return (
    <main className="grid min-h-screen place-items-center px-4">
      <div className="card w-full max-w-md p-7">
        <div className="flex items-center gap-3">
          <Logo size={34} />
          <span className="text-ink-3">↔</span>
          <span className="grid size-[34px] place-items-center rounded-lg bg-[#d97757]/15 text-[#b4532f]">
            <Bot size={18} />
          </span>
        </div>
        <h1 className="mt-5 text-xl font-bold tracking-tight">
          {client.name} wants to access your CourseForge
        </h1>
        <p className="mt-1.5 text-sm text-ink-2">
          Signed in as {user.name} ({user.email}). It will act as you, with your <strong>{user.role.toLowerCase()}</strong> role.
        </p>
        {/* The name is whatever the app registered with; where it sends you back to is what identifies it. */}
        <p className="mt-2 text-sm text-ink-2">
          Approving sends you back to <strong className="break-all text-ink">{returnTo(q.redirect_uri)}</strong>. Only continue if you started this from that app.
        </p>
        <ul className="mt-5 space-y-2 text-sm">
          {["See your courses", ...(user.role === "VIEWER" ? [] : ["Create and edit courses, lessons and blocks", "Add images and export courses"])].map((t) => (
            <li key={t} className="flex items-start gap-2">
              <Check size={16} className="mt-0.5 shrink-0 text-emerald-600" /> {t}
            </li>
          ))}
        </ul>
        <p className="mt-5 flex items-start gap-2 rounded-lg bg-canvas px-3 py-2.5 text-[12.5px] text-ink-2">
          <ShieldCheck size={15} className="mt-px shrink-0" /> You can revoke access any time in AI connections. Its edits appear live in the editor, labelled as AI.
        </p>
        <div className="mt-6 flex gap-2">
          <form action={denyAction} className="flex-1">
            {hidden}
            <button className="btn-ghost h-10 w-full border border-line">Deny</button>
          </form>
          <form action={approveAction} className="flex-1">
            {hidden}
            <button className="btn-primary h-10 w-full">Allow</button>
          </form>
        </div>
      </div>
    </main>
  );
}

/** Where approval returns to, as a person would recognise it: the host for web addresses, the scheme for desktop apps. */
function returnTo(uri: string): string {
  try {
    const u = new URL(uri);
    return u.protocol === "https:" || u.protocol === "http:" ? u.host : `${u.protocol}//${u.host}${u.pathname}`.replace(/\/+$/, "");
  } catch {
    return uri;
  }
}
