import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { audit } from "./audit";
import { hashPassword, revokeSessions } from "./auth";
import { prisma } from "./db";
import { emailConfigured, mailer } from "./notify";
import { orgSettings } from "./org";
import { passwordAllowed } from "./sso";

/**
 * "Forgot password?": a member asks for a link by email, then chooses a new password. The link works once and
 * for an hour; only its hash is stored. Asking never reveals whether an account exists. Using the link signs
 * the member out everywhere and clears any "must change password" flag (they just chose one).
 */

const TTL_MS = 60 * 60_000;
const PUBLIC_URL = (process.env.PUBLIC_URL ?? "http://localhost:3100").replace(/\/$/, "");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const resetUrl = (token: string) => `${PUBLIC_URL}/reset/${token}`;
export const resetAvailable = () => emailConfigured().ok;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Email a reset link if the address belongs to an active member who can use a password. Always "succeeds". */
export async function requestPasswordReset(rawEmail: string, ip: string): Promise<void> {
  if (!resetAvailable()) throw new Error("Email isn't set up on this CourseForge. Ask an owner to reset your password in Admin → Members.");
  const email = rawEmail.trim().toLowerCase().slice(0, 320);
  if (!email.includes("@")) throw new Error("Enter your email address.");
  // Limits (whether or not the account exists, so they reveal nothing): 3 links per address and 10 per network an hour.
  const hour = new Date(Date.now() - 3_600_000);
  const [byIp, user] = await Promise.all([ip ? prisma.passwordReset.count({ where: { ip, createdAt: { gt: hour } } }) : 0, prisma.user.findUnique({ where: { email } })]);
  if (byIp >= 10) throw new Error("Too many requests from your network. Try again in an hour.");
  if (!user || user.disabledAt) return;
  const org = await orgSettings();
  // Members who sign in with SSO only don't get a password to reset (silently, like an unknown address).
  if (!passwordAllowed(org, user.role)) return;
  if ((await prisma.passwordReset.count({ where: { userId: user.id, createdAt: { gt: hour } } })) >= 3) return;
  const token = randomBytes(32).toString("base64url");
  await prisma.passwordReset.create({ data: { userId: user.id, tokenHash: sha(token), expiresAt: new Date(Date.now() + TTL_MS), ip } });
  await audit({ id: user.id, name: user.name }, "auth.password-reset-requested", { type: "user", id: user.id, label: email });
  const link = resetUrl(token);
  const name = org.name || "CourseForge";
  await mailer()
    .sendMail({
      from: process.env.MAIL_FROM,
      to: email,
      subject: `Reset your ${name} password`,
      text: `Hi ${user.name}, someone (hopefully you) asked to reset your password for ${name}.\n\nChoose a new password: ${link}\n\nThe link works once, for an hour. If you didn't ask, ignore this email: your password stays the same.\n\n— ${name} (CourseForge)`,
      html: `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#1c1d22;max-width:560px">
<p style="font-size:17px;font-weight:600;margin:0 0 8px">Reset your password</p>
<p style="margin:0 0 12px">Hi ${esc(user.name)}, someone (hopefully you) asked to reset your password for ${esc(name)}.</p>
<p style="margin:16px 0"><a href="${esc(link)}" style="display:inline-block;background:#1f4fd8;color:#fff;text-decoration:none;padding:9px 16px;border-radius:8px;font-weight:600">Choose a new password</a></p>
<p style="margin:0 0 12px">The link works once, for an hour. If you didn't ask, ignore this email: your password stays the same.</p>
<p style="font-size:12.5px;color:#5c5f6a;margin:16px 0 0">${esc(name)} · CourseForge</p></div>`,
    })
    .catch((e) => console.error("[reset] email failed:", e instanceof Error ? e.message : e));
}

/** The reset a link points at, if it's still usable. */
export async function findReset(token: string) {
  if (!/^[A-Za-z0-9_-]{30,64}$/.test(token)) return null;
  const r = await prisma.passwordReset.findUnique({ where: { tokenHash: sha(token) }, include: { user: { select: { id: true, name: true, email: true, disabledAt: true } } } });
  if (!r || r.usedAt || r.expiresAt < new Date() || r.user.disabledAt) return null;
  return r;
}

/** Set the new password from a reset link. */
export async function completePasswordReset(token: string, password: string, confirm: string): Promise<{ email: string }> {
  const r = await findReset(token);
  if (!r) throw new Error("This link has expired or was already used. Ask for a new one.");
  const min = (await orgSettings()).minPasswordLength;
  if (password.length < min) throw new Error(`Use a password of at least ${min} characters.`);
  if (password.length > 200) throw new Error("Use a password of at most 200 characters.");
  if (password !== confirm) throw new Error("The passwords don't match.");
  // Claim the link first, so two submissions can't both use it.
  const claimed = await prisma.passwordReset.updateMany({ where: { id: r.id, usedAt: null }, data: { usedAt: new Date() } });
  if (claimed.count !== 1) throw new Error("This link has expired or was already used. Ask for a new one.");
  await prisma.user.update({ where: { id: r.userId }, data: { passwordHash: await hashPassword(password), mustChangePassword: false } });
  // Any other links still out there stop working, and every signed-in browser is signed out.
  await prisma.passwordReset.updateMany({ where: { userId: r.userId, usedAt: null }, data: { usedAt: new Date() } });
  await revokeSessions(r.userId);
  await audit({ id: r.user.id, name: r.user.name }, "auth.password-reset", { type: "user", id: r.user.id, label: r.user.email });
  return { email: r.user.email };
}
