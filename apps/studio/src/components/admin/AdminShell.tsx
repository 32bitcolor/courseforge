import { Bot, BookOpen, Camera, GraduationCap, KeyRound, LayoutDashboard, ScrollText, Server, Settings2, Users } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { AppShell } from "@/components/AppShell";
import type { SessionUser } from "@/lib/auth";

const NAV = [
  { id: "overview", href: "/admin", label: "Overview", icon: LayoutDashboard },
  { id: "members", href: "/admin/members", label: "Members", icon: Users },
  { id: "courses", href: "/admin/courses", label: "Courses", icon: BookOpen },
  { id: "sso", href: "/admin/sso", label: "Single sign-on", icon: KeyRound },
  { id: "ai", href: "/admin/ai", label: "AI access", icon: Bot },
  { id: "lti", href: "/admin/lti", label: "LMS connections", icon: GraduationCap },
  { id: "capture", href: "/admin/capture", label: "Screen capture", icon: Camera },
  { id: "audit", href: "/admin/audit", label: "Audit log", icon: ScrollText },
  { id: "settings", href: "/admin/settings", label: "Settings", icon: Settings2 },
  // Only when hosted sign-up is on (TENANT_SIGNUP=1).
  { id: "tenants", href: "/admin/tenants", label: "Hosted CourseForges", icon: Server },
] as const;
export type AdminSection = (typeof NAV)[number]["id"];

/** Owner-only administration: a section nav beside the page. */
export function AdminShell({ user, active, title, intro, children, actions }: { user: SessionUser; active: AdminSection; title: string; intro?: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <AppShell user={user} active="admin">
      <div className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)] gap-5 px-4 py-6 sm:px-6 md:grid-cols-[200px_minmax(0,1fr)] md:gap-8 md:py-8">
        <nav aria-label="Administration" className="-mx-4 flex gap-1 overflow-x-auto px-4 text-sm md:mx-0 md:block md:space-y-0.5 md:overflow-visible md:px-0">
          <p className="hidden px-2.5 pb-2 text-[11px] font-semibold tracking-wide text-ink-3 md:block">ADMINISTRATION</p>
          {NAV.filter((n) => n.id !== "tenants" || process.env.TENANT_SIGNUP === "1").map((n) => (
            <Link key={n.id} href={n.href} aria-current={active === n.id ? "page" : undefined} className={`btn-ghost h-9 shrink-0 justify-start whitespace-nowrap px-2.5 md:w-full ${active === n.id ? "bg-black/[0.05] text-ink" : "text-ink-2"}`}>
              <n.icon size={15} /> {n.label}
            </Link>
          ))}
        </nav>
        <main className="min-w-0 space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-[26px] font-bold tracking-tight">{title}</h1>
              {intro && <p className="mt-1 max-w-2xl text-sm text-ink-2">{intro}</p>}
            </div>
            {actions}
          </div>
          {children}
        </main>
      </div>
    </AppShell>
  );
}

export const ago = (d: Date | null | undefined) => {
  if (!d) return "Never";
  const s = (Date.now() - d.getTime()) / 1000;
  if (s < 90) return "Just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)} days ago`;
  return d.toLocaleDateString();
};
export const bytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`);
