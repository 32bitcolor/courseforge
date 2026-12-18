import { Download } from "lucide-react";
import Link from "next/link";
import { AdminShell } from "@/components/admin/AdminShell";
import { AUDIT_LABELS, type AuditAction } from "@/lib/audit";
import { auditCount, auditEvents, type AuditFilter } from "@/lib/audit-query";
import { requireOwner } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const metadata = { title: "Audit log · Admin" };
const PAGE = 50;
const CATEGORIES = [
  ["auth.", "Sign-ins and sessions"],
  ["member.", "Members"],
  ["course.", "Courses"],
  ["review-link.", "Review links"],
  ["token.", "AI tokens"],
  ["template.", "Templates"],
  ["settings.", "Settings"],
] as const;

/** Audit details are stored as JSON; show them as short "Key: value" pairs. */
function detailText(detail: unknown): string {
  if (detail === null || typeof detail !== "object") return String(detail).slice(0, 160);
  const label = (k: string) => k.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
  const value = (v: unknown) => (Array.isArray(v) ? v.join(", ") : typeof v === "object" && v ? JSON.stringify(v) : String(v));
  return Object.entries(detail as Record<string, unknown>)
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .map(([k, v]) => `${label(k)}: ${value(v)}`)
    .join(" · ")
    .slice(0, 160);
}

export default async function AuditAdmin({ searchParams }: { searchParams: Promise<AuditFilter & { page?: string }> }) {
  const user = await requireOwner();
  const { page = "1", ...f } = await searchParams;
  const p = Math.max(1, Number(page) || 1);
  const [events, total, members] = await Promise.all([auditEvents(f, PAGE, (p - 1) * PAGE), auditCount(f), prisma.user.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } })]);
  const qs = (extra: Record<string, string>) => `?${new URLSearchParams({ ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), ...extra })}`;
  return (
    <AdminShell
      user={user}
      active="audit"
      title="Audit log"
      intro="Sign-ins, member and role changes, course deletions and exports, review links, AI tokens and settings changes. Kept indefinitely."
      actions={
        <a href={`/api/admin/audit${qs({})}`} className="btn-ghost h-9 border border-line px-3 text-[13px]" download>
          <Download size={15} /> Export CSV
        </a>
      }
    >
      <form className="grid gap-2 sm:grid-cols-[1.2fr_1fr_1fr_150px_150px_auto] sm:items-end" role="search">
        <div>
          <label className="label" htmlFor="a-q">
            Search
          </label>
          <input className="field" id="a-q" name="q" defaultValue={f.q ?? ""} placeholder="Course, email, name…" />
        </div>
        <div>
          <label className="label" htmlFor="a-action">
            What
          </label>
          <select className="field" id="a-action" name="action" defaultValue={f.action ?? ""}>
            <option value="">Everything</option>
            {CATEGORIES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
            {(Object.keys(AUDIT_LABELS) as AuditAction[]).map((a) => (
              <option key={a} value={a}>
                · {AUDIT_LABELS[a]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="a-actor">
            Who
          </label>
          <select className="field" id="a-actor" name="actor" defaultValue={f.actor ?? ""}>
            <option value="">Anyone</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="a-from">
            From
          </label>
          <input className="field" type="date" id="a-from" name="from" defaultValue={f.from ?? ""} />
        </div>
        <div>
          <label className="label" htmlFor="a-to">
            To
          </label>
          <input className="field" type="date" id="a-to" name="to" defaultValue={f.to ?? ""} />
        </div>
        <button className="btn-ghost h-10 border border-line px-3">Filter</button>
      </form>
      {/* Focusable: long entries can make the table scroll sideways, and keyboard users must be able to scroll it. */}
      <div className="card overflow-x-auto" tabIndex={0} role="region" aria-label="Audit log entries">
        <table className="w-full text-sm">
          <caption className="sr-only">Audit events</caption>
          <thead className="border-b border-line bg-canvas text-left text-[12px] font-semibold text-ink-2">
            <tr>
              <th scope="col" className="px-4 py-2.5">When</th>
              <th scope="col" className="px-4 py-2.5">Who</th>
              <th scope="col" className="px-4 py-2.5">What</th>
              <th scope="col" className="px-4 py-2.5">Details</th>
            </tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.id} className="border-b border-line align-top last:border-0">
                <td className="whitespace-nowrap px-4 py-2.5 text-ink-2">
                  <time dateTime={e.at.toISOString()}>{e.at.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC</time>
                </td>
                <td className="px-4 py-2.5">
                  {e.actorName || <span className="text-ink-3">Unknown</span>}
                  {e.ip && <span className="block text-[11.5px] text-ink-3">{e.ip}</span>}
                </td>
                <td className="px-4 py-2.5">
                  <span className={e.action.includes("failed") || e.action.includes("locked") ? "font-semibold text-red-700" : ""}>{AUDIT_LABELS[e.action as AuditAction] ?? e.action}</span>
                  {e.targetLabel && <span className="block text-[12.5px] text-ink-2">{e.targetLabel}</span>}
                </td>
                <td className="px-4 py-2.5 text-[12px] text-ink-3">{e.detail ? detailText(e.detail) : ""}</td>
              </tr>
            ))}
            {events.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-8 text-center text-ink-3">
                  No events match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <nav aria-label="Pages" className="flex items-center justify-between text-sm text-ink-2">
        <span>
          {total} event{total === 1 ? "" : "s"}
        </span>
        <span className="flex gap-1">
          {p > 1 && (
            <Link className="btn-ghost h-8 border border-line px-2.5" href={qs({ page: String(p - 1) })}>
              Newer
            </Link>
          )}
          {p * PAGE < total && (
            <Link className="btn-ghost h-8 border border-line px-2.5" href={qs({ page: String(p + 1) })}>
              Older
            </Link>
          )}
        </span>
      </nav>
    </AdminShell>
  );
}
