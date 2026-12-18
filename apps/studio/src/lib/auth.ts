import "server-only";
import { SignJWT, jwtVerify } from "jose";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { cache } from "react";
import type { Role } from "@/generated/prisma/client";
import { clientIpFrom } from "./client-ip";
import { prisma } from "./db";
import { orgSettings } from "./org";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const COOKIE = "cf_session";
const MAX_AGE = 60 * 60 * 24 * 30;

function key(name: "SESSION_SECRET" | "COLLAB_SECRET") {
  const v = process.env[name] ?? "";
  if (v.length < 32) throw new Error(`${name} must be set (32+ chars)`);
  return new TextEncoder().encode(v);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [, salt, hash] = stored.split("$");
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const actual = await scrypt(password, Buffer.from(salt, "base64"), expected.length);
  return timingSafeEqual(actual, expected);
}

/** Start a session for this browser: a Session row (listable, revocable) whose id the cookie carries. */
export async function startSession(userId: string) {
  const days = Math.max(1, (await orgSettings()).sessionDays);
  const h = await headers();
  const session = await prisma.session.create({
    data: {
      userId,
      userAgent: (h.get("user-agent") ?? "").slice(0, 300),
      ip: clientIpFrom(h),
      expiresAt: new Date(Date.now() + days * 86_400_000),
    },
  });
  const token = await new SignJWT({ sid: session.id }).setProtectedHeader({ alg: "HS256" }).setSubject(userId).setIssuedAt().setExpirationTime(`${days * 86_400}s`).sign(key("SESSION_SECRET"));
  (await cookies()).set(COOKIE, token, { httpOnly: true, sameSite: "lax", secure: (process.env.PUBLIC_URL ?? "").startsWith("https:"), path: "/", maxAge: days * 86_400 });
  await prisma.user.update({ where: { id: userId }, data: { lastActiveAt: new Date() } });
}

/** Sign this browser out (the session is revoked, not just the cookie dropped). */
export async function endSession() {
  const u = await currentUser();
  if (u?.sessionId) await prisma.session.updateMany({ where: { id: u.sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
  (await cookies()).delete(COOKIE);
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  /** Present for browser sessions (not for AI tokens). */
  sessionId?: string;
  mustChangePassword?: boolean;
}

const SEEN_EVERY = 5 * 60_000;

/** The signed-in user, or null. Cached per request. Revoked, expired or idle sessions and suspended members are signed out. */
export const currentUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key("SESSION_SECRET"));
    if (typeof payload.sid !== "string") return null;
    const s = await prisma.session.findUnique({ where: { id: payload.sid }, include: { user: { select: { id: true, email: true, name: true, role: true, disabledAt: true, mustChangePassword: true } } } });
    if (!s || s.revokedAt || s.expiresAt < new Date() || s.user.disabledAt || s.userId !== payload.sub) return null;
    const idle = (await orgSettings()).idleTimeoutHours;
    if (idle > 0 && Date.now() - s.lastSeenAt.getTime() > idle * 3_600_000) {
      await prisma.session.update({ where: { id: s.id }, data: { revokedAt: new Date() } });
      return null;
    }
    if (Date.now() - s.lastSeenAt.getTime() > SEEN_EVERY) {
      const now = new Date();
      await prisma.$transaction([prisma.session.update({ where: { id: s.id }, data: { lastSeenAt: now } }), prisma.user.update({ where: { id: s.userId }, data: { lastActiveAt: now } })]);
    }
    const { disabledAt: _d, ...user } = s.user;
    void _d;
    return { ...user, sessionId: s.id };
  } catch {
    return null;
  }
});

export async function requireUser(): Promise<SessionUser> {
  const u = await currentUser();
  if (!u) redirect("/login");
  // After an owner resets their password, a member must choose a new one before anything else.
  if (u.mustChangePassword) {
    const path = (await headers()).get("x-cf-path") ?? "";
    if (!path.startsWith("/settings/account")) redirect("/settings/account?tab=security&required=1");
  }
  return u;
}

export async function requireOwner(): Promise<SessionUser> {
  const u = await requireUser();
  if (u.role !== "OWNER") redirect("/");
  return u;
}

/** Sign a member out everywhere (optionally keeping one session, e.g. the current browser). */
export async function revokeSessions(userId: string, keep?: string) {
  await prisma.session.updateMany({ where: { userId, revokedAt: null, ...(keep && { id: { not: keep } }) }, data: { revokedAt: new Date() } });
}

/** Short-lived token the browser presents to the collab server for one course. */
export async function mintCollabToken(user: SessionUser, courseId: string): Promise<string> {
  return new SignJWT({ course: courseId, role: user.role, name: user.name })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuer("studio")
    .setAudience("collab")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(key("COLLAB_SECRET"));
}
