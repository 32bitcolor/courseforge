"use client";

import { useActionState, type ReactNode } from "react";
import type { FormState } from "@/app/actions";

export function AuthCard({ title, subtitle, action, submit, children, before, after, hideForm }: { title: string; subtitle: string; action: (s: FormState, f: FormData) => Promise<FormState>; submit: string; children: ReactNode; before?: ReactNode; after?: ReactNode; hideForm?: boolean }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <main className="grid min-h-screen place-items-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-2.5">
          <Logo />
          <span className="text-[15px] font-bold tracking-tight">CourseForge</span>
        </div>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <p className="mt-1.5 text-sm text-ink-3">{subtitle}</p>
        {before && <div className="mt-7">{before}</div>}
        {!hideForm && (
        <form action={formAction} className={`${before ? "" : "mt-7 "}space-y-4`}>
          {children}
          {state?.error && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {state.error}
            </p>
          )}
          <button className="btn-primary w-full" disabled={pending}>
            {pending ? "Please wait…" : submit}
          </button>
        </form>
        )}
        {after}
      </div>
    </main>
  );
}

export function Logo({ size = 28 }: { size?: number }) {
  // CourseForge mark: an anvil with a glowing open book on it (see docs/brand).
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="8" fill="#16181d" />
      <g transform="translate(3.4 4.6) scale(0.395)">
        <path fill="#fff" d="M14 44.5H50Q52.5 44.5 52.5 47V53.5H36V51H28V53.5H11.5V47Q11.5 44.5 14 44.5ZM24 31.5H40C37.5 35.8 37.5 39.6 43 44.5H21C26.5 39.6 26.5 35.8 24 31.5ZM3 21C9 20.6 13 20.5 17 20.5H58Q60.5 20.5 60.5 23V27Q60.5 29.5 58 29.5H21C14 29.5 8 26.5 3 21Z" />
        <path fill="#f2622e" d="M31.1 18.6C27 15.6 21.5 14.8 15.5 15.6V8.4C21.5 7.6 27 8.6 31.1 11.8ZM32.9 18.6C37 15.6 42.5 14.8 48.5 15.6V8.4C42.5 7.6 37 8.6 32.9 11.8Z" />
        <path fill="none" stroke="#f2622e" strokeWidth="2.4" strokeLinecap="round" d="M32 6.2V2M25.2 6.6L22.8 3.2M38.8 6.6L41.2 3.2" />
      </g>
    </svg>
  );
}
