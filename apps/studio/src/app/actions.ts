"use server";

import { atLeast, courseAccess, folderAccess } from "@/lib/access";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit, clientIp } from "@/lib/audit";
import { LoginThrottle } from "@/lib/login-throttle";
import { currentUser, endSession, hashPassword, requireUser, revokeSessions, startSession, verifyPassword } from "@/lib/auth";
import { createCourse } from "@/lib/courses";
import { prisma } from "@/lib/db";
import { TEMPLATES, type TemplateId } from "@/lib/templates";
import { orgSettings } from "@/lib/org";
import { passwordAllowed } from "@/lib/sso";
import { safeNext } from "@/lib/safe-next";
import { startingCourse } from "@/lib/format-presets";

export type FormState = { error?: string } | undefined;

export async function setupAction(_: FormState, form: FormData): Promise<FormState> {
  // First-run only: the first account becomes the owner.
  if ((await prisma.user.count()) > 0) return { error: "Setup is already complete. Sign in instead." };
  // On a public server, only someone holding SETUP_TOKEN (from the server's .env) can claim ownership.
  const required = process.env.SETUP_TOKEN;
  if (required && form.get("token") !== required) return { error: "This setup link is invalid. Use the link with the setup token." };
  const name = String(form.get("name") ?? "").trim();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  if (!name || !email.includes("@")) return { error: "Enter your name and a valid email." };
  if (password.length < 10) return { error: "Use a password of at least 10 characters." };
  const user = await prisma.user.create({ data: { name, email, passwordHash: await hashPassword(password), role: "OWNER" } });
  await startSession(user.id);
  await audit(user, "member.added", { type: "user", id: user.id, label: email }, { role: "OWNER", setup: true });
  redirect("/");
}

// Failed sign-ins, per email and per client IP (see LoginThrottle). On globalThis: one instance per server.
const g = globalThis as typeof globalThis & { __cfThrottle?: LoginThrottle; __cfDummyHash?: string };
const throttle: LoginThrottle = (g.__cfThrottle ??= new LoginThrottle());
const dummyHash = async () => (g.__cfDummyHash ??= await hashPassword("not-a-real-password"));

export async function loginAction(_: FormState, form: FormData): Promise<FormState> {
  const email = String(form.get("email") ?? "").trim().toLowerCase().slice(0, 320);
  const password = String(form.get("password") ?? "");
  const limit = (await orgSettings()).lockoutAttempts;
  const ip = await clientIp();
  const wait = throttle.blocked(email, ip, limit);
  if (wait === "ip") return { error: "Too many failed sign-ins from your network. Wait 15 minutes and try again." };
  if (wait === "email") return { error: "Too many attempts. Wait 15 minutes, or ask an owner to reset your password." };
  const user = await prisma.user.findUnique({ where: { email } });
  // Unknown emails still cost a password check, so response time doesn't reveal who has an account.
  const valid = await verifyPassword(password, user?.passwordHash ?? (await dummyHash()));
  if (!user || !valid) {
    const n = throttle.fail(email, ip);
    await audit(user ? { id: user.id, name: user.name } : null, limit > 0 && n >= limit ? "auth.locked" : "auth.sign-in-failed", { type: "user", id: user?.id, label: email });
    return { error: "Email or password is incorrect." };
  }
  if (user.disabledAt) return { error: "This account is suspended. Ask an owner of this CourseForge to reactivate it." };
  if (!passwordAllowed(await orgSettings(), user.role)) return { error: "This CourseForge uses single sign-on. Use the sign-in button above." };
  throttle.succeed(email);
  await startSession(user.id);
  await audit(user, "auth.sign-in", { type: "user", id: user.id, label: email });
  if (user.mustChangePassword) redirect("/settings/account?tab=security&required=1");
  // Only same-site relative paths (prevents open redirects).
  redirect(safeNext(String(form.get("next") ?? "/")));
}

export async function logoutAction() {
  const u = await currentUser();
  if (u) await audit(u, "auth.sign-out", { type: "user", id: u.id, label: u.email });
  await endSession();
  redirect("/login");
}

export async function createCourseAction(form: FormData) {
  const user = await requireUser();
  if (user.role === "VIEWER") throw new Error("Viewers can't create courses");
  const template = (String(form.get("template") ?? "blank") as TemplateId) in TEMPLATES ? (String(form.get("template")) as TemplateId) : "blank";
  const title = String(form.get("title") ?? "").trim() || "Untitled course";
  // New content starts from the format's preset, then the organisation's default brand kit.
  const input = await startingCourse(TEMPLATES[template].build(title));
  // Created inside the folder being browsed, when the person may add to it.
  const folderId = String(form.get("folderId") ?? "") || null;
  const id = await createCourse(user.id, input, { folderId: folderId && atLeast(await folderAccess(user, folderId), "edit") ? folderId : null });
  await audit(user, "course.created", { type: "course", id, label: title });
  redirect(`/courses/${id}`);
}

/* ------------------------------------------------------------------ members */

const ROLES = ["OWNER", "EDITOR", "VIEWER"] as const;
type RoleName = (typeof ROLES)[number];

async function requireOwnerAction() {
  const user = await requireUser();
  if (user.role !== "OWNER") throw new Error("Only owners can manage members.");
  return user;
}
const temporaryPassword = async () => (await import("node:crypto")).randomBytes(12).toString("base64url");
const otherOwners = (id: string) => prisma.user.count({ where: { role: "OWNER", disabledAt: null, id: { not: id } } });

export type MemberState = { error?: string; created?: { name: string; email: string; password: string } } | undefined;

/** Owner adds a member; a one-time password is generated and shown once (they choose their own at first sign-in). */
export async function addMemberAction(_: MemberState, form: FormData): Promise<MemberState> {
  const me = await requireOwnerAction();
  const name = String(form.get("name") ?? "").trim();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const role = String(form.get("role") ?? "EDITOR") as RoleName;
  if (!name || !email.includes("@")) return { error: "Enter a name and a valid email." };
  if (!ROLES.includes(role)) return { error: "Choose a role." };
  if (await prisma.user.findUnique({ where: { email } })) return { error: "Someone with that email is already a member." };
  const password = await temporaryPassword();
  const user = await prisma.user.create({ data: { name, email, role, passwordHash: await hashPassword(password), mustChangePassword: true } });
  await audit(me, "member.added", { type: "user", id: user.id, label: email }, { role });
  revalidatePath("/admin/members");
  return { created: { name, email, password } };
}

export async function changeRoleAction(form: FormData) {
  const me = await requireOwnerAction();
  const id = String(form.get("id"));
  const role = String(form.get("role")) as RoleName;
  if (!ROLES.includes(role)) return;
  const target = await prisma.user.findUnique({ where: { id } });
  if (!target || target.role === role) return;
  if (target.role === "OWNER" && (await otherOwners(id)) === 0) return; // keep at least one active owner
  await prisma.user.update({ where: { id }, data: { role } });
  await audit(me, "member.role-changed", { type: "user", id, label: target.email }, { from: target.role, to: role });
  revalidatePath("/admin/members");
}

export async function updateMemberAction(form: FormData) {
  const me = await requireOwnerAction();
  const id = String(form.get("id"));
  const name = String(form.get("name") ?? "").trim();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  if (!name || !email.includes("@")) return;
  const clash = await prisma.user.findUnique({ where: { email } });
  if (clash && clash.id !== id) return;
  const before = await prisma.user.update({ where: { id }, data: { name, email } });
  await audit(me, "member.updated", { type: "user", id, label: before.email });
  revalidatePath("/admin/members");
}

/** Suspend: can't sign in; sessions end and AI tokens stop working. Courses stay put. */
export async function suspendMemberAction(form: FormData) {
  const me = await requireOwnerAction();
  const id = String(form.get("id"));
  if (id === me.id) return;
  const target = await prisma.user.findUnique({ where: { id } });
  if (!target || target.disabledAt) return;
  if (target.role === "OWNER" && (await otherOwners(id)) === 0) return;
  await prisma.user.update({ where: { id }, data: { disabledAt: new Date() } });
  await revokeSessions(id);
  await audit(me, "member.suspended", { type: "user", id, label: target.email });
  revalidatePath("/admin/members");
}

export async function reactivateMemberAction(form: FormData) {
  const me = await requireOwnerAction();
  const id = String(form.get("id"));
  const target = await prisma.user.update({ where: { id }, data: { disabledAt: null } });
  await audit(me, "member.reactivated", { type: "user", id, label: target.email });
  revalidatePath("/admin/members");
}

export type ResetState = { error?: string; password?: string; email?: string } | undefined;

/** A new one-time password (shown once); the member must change it at sign-in. Their sessions end. */
export async function resetPasswordAction(_: ResetState, form: FormData): Promise<ResetState> {
  const me = await requireOwnerAction();
  const id = String(form.get("id"));
  if (id === me.id) return { error: "Change your own password on your account page." };
  const password = await temporaryPassword();
  const target = await prisma.user.update({ where: { id }, data: { passwordHash: await hashPassword(password), mustChangePassword: true } });
  await revokeSessions(id);
  await audit(me, "member.password-reset", { type: "user", id, label: target.email });
  return { password, email: target.email };
}

export async function signOutMemberAction(form: FormData) {
  const me = await requireOwnerAction();
  const id = String(form.get("id"));
  const target = await prisma.user.findUniqueOrThrow({ where: { id } });
  await revokeSessions(id, id === me.id ? me.sessionId : undefined);
  await audit(me, "auth.sessions-revoked", { type: "user", id, label: target.email });
  revalidatePath("/admin/members");
}

/** Remove a member; their courses, uploads, kits and templates move to the chosen member (default: you). */
export async function removeMemberAction(form: FormData) {
  const me = await requireOwnerAction();
  const id = String(form.get("id"));
  if (id === me.id) return; // owners can't remove themselves
  const to = String(form.get("transferTo") || me.id);
  const target = await prisma.user.findUnique({ where: { id } });
  if (!target || to === id || !(await prisma.user.findUnique({ where: { id: to } }))) return;
  if (target.role === "OWNER" && (await otherOwners(id)) === 0) return;
  const moved = await prisma.course.count({ where: { ownerId: id } });
  await prisma.$transaction([
    prisma.course.updateMany({ where: { ownerId: id }, data: { ownerId: to } }),
    prisma.asset.updateMany({ where: { uploaderId: id }, data: { uploaderId: to } }),
    prisma.brandKit.updateMany({ where: { createdById: id }, data: { createdById: to } }),
    prisma.blockTemplate.updateMany({ where: { createdById: id }, data: { createdById: to } }),
    prisma.libraryBank.updateMany({ where: { createdById: id }, data: { createdById: to } }),
    prisma.reviewLink.updateMany({ where: { createdById: id }, data: { createdById: to } }),
    prisma.user.delete({ where: { id } }),
  ]);
  await audit(me, "member.removed", { type: "user", id, label: target.email }, { coursesMovedTo: to, courses: moved });
  revalidatePath("/admin/members");
}

export async function changePasswordAction(_: FormState, form: FormData): Promise<FormState & { ok?: boolean }> {
  const user = await requireUser();
  const current = String(form.get("current") ?? "");
  const next = String(form.get("next") ?? "");
  const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  const min = Math.max(8, (await orgSettings()).minPasswordLength);
  if (!(await verifyPassword(current, row.passwordHash))) return { error: "Your current password is incorrect." };
  if (next.length < min) return { error: `Use a new password of at least ${min} characters.` };
  if (next === current) return { error: "Choose a password different from the current one." };
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(next), mustChangePassword: false } });
  // A new password signs out every other browser.
  await revokeSessions(user.id, user.sessionId);
  await audit(user, "auth.password-changed", { type: "user", id: user.id, label: user.email });
  return { ok: true };
}

/* ------------------------------------------------------------ AI connections */

export type TokenState = { error?: string; token?: string; name?: string } | undefined;

export async function createTokenAction(_: TokenState, form: FormData): Promise<TokenState> {
  const user = await requireUser();
  const name = String(form.get("name") ?? "").trim() || "Claude Code";
  const { issueToken } = await import("@/lib/tokens");
  const token = await issueToken({ userId: user.id, name, kind: "PERSONAL" });
  await audit(user, "token.created", { type: "token", label: name });
  revalidatePath("/settings/connections");
  return { token, name };
}

export async function revokeTokenAction(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("id"));
  const row = await prisma.apiToken.findUnique({ where: { id } });
  if (!row || (row.userId !== user.id && user.role !== "OWNER")) return;
  // Revoking an OAuth connection also revokes its refresh tokens.
  if (row.clientId) await prisma.apiToken.deleteMany({ where: { userId: row.userId, clientId: row.clientId } });
  else await prisma.apiToken.delete({ where: { id } });
  await audit(user, "token.revoked", { type: "token", id, label: row.name }, row.userId !== user.id ? { owner: row.userId } : undefined);
  revalidatePath("/settings/connections");
  revalidatePath("/admin/ai");
}
