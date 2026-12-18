import "server-only";
import { headers } from "next/headers";
import { prisma } from "./db";

/** Things owners can see in the audit log. */
export type AuditAction =
  | "auth.sign-in" | "auth.sign-in-failed" | "auth.locked" | "auth.sign-out" | "auth.password-changed" | "auth.password-reset-requested" | "auth.password-reset" | "auth.sessions-revoked"
  | "member.added" | "member.role-changed" | "member.suspended" | "member.reactivated" | "member.password-reset" | "member.removed" | "member.updated"
  | "course.created" | "course.deleted" | "course.transferred" | "course.exported" | "course.translated" | "course.imported"
  | "course.snapshot" | "course.snapshot-restored"
  | "course.duplicated" | "course.restored" | "course.purged"
  | "course.shared" | "course.unshared" | "course.visibility" | "course.moved"
  | "folder.created" | "folder.renamed" | "folder.deleted" | "folder.shared"
  | "review-link.created" | "review-link.revoked" | "review-link.comments-off" | "review-link.comments-on" | "review-link.requested" | "file-review.created" | "file-review.version" | "file-review.updated" | "file-review.revoked" | "file-review.deleted" | "source.added" | "source.removed"
  | "tenant.requested" | "tenant.approved" | "tenant.rejected" | "tenant.retried" | "tenant.removed" | "tenant.ready"
  | "backup.completed" | "backup.failed"
  | "live-package.created" | "live-package.published" | "live-package.revoked"
  | "share-link.created" | "share-link.deleted" | "share-link.password-set" | "share-link.password-removed"
  | "lti.platform-added" | "lti.platform-removed" | "lti.registration-link" | "lti.link-created"
  | "token.created" | "token.revoked"
  | "template.saved" | "template.deleted"
  | "storyline.uploaded"
  | "library-bank.created" | "library-bank.updated" | "library-bank.deleted"
  | "brand-kit.saved" | "brand-kit.deleted"
  | "capture.profile-saved" | "capture.profile-deleted" | "capture.taken" | "capture.pages-found" | "capture.crawl-started" | "images.deleted" | "images.folder-deleted" | "course.images-signed-off"
  | "settings.changed" | "account.updated"
  | "auth.sso-failed" | "sso.settings-changed" | "scim.token-created" | "scim.token-revoked" | "oauth-client.created" | "oauth-client.deleted";

export const AUDIT_LABELS: Record<AuditAction, string> = {
  "storyline.uploaded": "Uploaded Storyline content",
  "capture.profile-saved": "Saved a capture profile",
  "capture.profile-deleted": "Deleted a capture profile",
  "capture.taken": "Captured a screenshot",
  "capture.pages-found": "Found an app's pages",
  "capture.crawl-started": "Started capturing every page of an app",
  "images.deleted": "Deleted images from the library",
  "images.folder-deleted": "Deleted an image folder",
  "course.images-signed-off": "Signed off updated images",
  "auth.sign-in": "Signed in",
  "auth.sign-in-failed": "Failed sign-in",
  "auth.locked": "Sign-in locked (too many attempts)",
  "auth.sign-out": "Signed out",
  "auth.password-changed": "Changed password",
  "auth.password-reset-requested": "Asked for a password reset link",
  "auth.password-reset": "Reset password from an emailed link",
  "auth.sessions-revoked": "Signed out of other sessions",
  "member.added": "Added a member",
  "member.role-changed": "Changed a role",
  "member.suspended": "Suspended a member",
  "member.reactivated": "Reactivated a member",
  "member.password-reset": "Reset a password",
  "member.removed": "Removed a member",
  "member.updated": "Edited a member",
  "course.created": "Created a course",
  "course.deleted": "Moved a course to Deleted",
  "course.transferred": "Transferred a course",
  "course.exported": "Exported a course",
  "course.translated": "Imported a translation",
  "course.imported": "Imported a course from a file",
  "course.duplicated": "Duplicated a course",
  "course.restored": "Restored a deleted course",
  "course.purged": "Permanently deleted a course",
  "course.shared": "Shared a course",
  "course.unshared": "Stopped sharing a course",
  "course.visibility": "Changed who can see a course",
  "course.moved": "Moved a course",
  "folder.created": "Created a folder",
  "folder.renamed": "Renamed a folder",
  "folder.deleted": "Deleted a folder",
  "folder.shared": "Changed a team folder's members",
  "review-link.created": "Created a review link",
  "review-link.revoked": "Turned off a review link",
  "review-link.comments-off": "Turned comments off on a review link",
  "review-link.comments-on": "Turned comments on for a review link",
  "review-link.requested": "Asked people to review",
  "file-review.created": "Shared a file for review",
  "file-review.version": "Uploaded a new version of a file in review",
  "file-review.updated": "Changed a file review's settings",
  "file-review.revoked": "Turned off a file review",
  "file-review.deleted": "Deleted a file review",
  "source.added": "Added source content to a course",
  "source.removed": "Removed source content from a course",
  "tenant.requested": "Someone asked for a CourseForge",
  "tenant.approved": "Approved a CourseForge request",
  "tenant.rejected": "Declined a CourseForge request",
  "tenant.retried": "Retried setting up a CourseForge",
  "tenant.removed": "Removed a hosted CourseForge",
  "tenant.ready": "A hosted CourseForge is ready",
  "backup.completed": "Nightly backup completed",
  "backup.failed": "Nightly backup had problems",
  "live-package.created": "Created a live package",
  "live-package.published": "Published a live package update",
  "course.snapshot": "Saved a course snapshot",
  "course.snapshot-restored": "Restored a course snapshot",
  "live-package.revoked": "Turned off a live package",
  "share-link.created": "Created a share link",
  "share-link.password-set": "Set a share link's password",
  "share-link.password-removed": "Removed a share link's password",
  "share-link.deleted": "Deleted a share link and its results",
  "lti.platform-added": "Connected an LMS (LTI)",
  "lti.platform-removed": "Disconnected an LMS (LTI)",
  "lti.registration-link": "Made an LMS registration link",
  "lti.link-created": "Published a course for LMSs (LTI)",
  "token.created": "Created an AI token",
  "token.revoked": "Revoked an AI token",
  "template.saved": "Saved a template",
  "template.deleted": "Deleted a template",
  "library-bank.created": "Added a question bank to the library",
  "library-bank.updated": "Updated a library question bank",
  "library-bank.deleted": "Deleted a library question bank",
  "brand-kit.saved": "Saved a brand kit",
  "brand-kit.deleted": "Deleted a brand kit",
  "settings.changed": "Changed organisation settings",
  "account.updated": "Updated their profile",
  "auth.sso-failed": "Single sign-on was refused",
  "sso.settings-changed": "Changed single sign-on settings",
  "scim.token-created": "Created a SCIM provisioning token",
  "scim.token-revoked": "Revoked the SCIM provisioning token",
  "oauth-client.created": "Added a gateway client (OAuth)",
  "oauth-client.deleted": "Removed a gateway client (OAuth)",
};

export async function clientIp(): Promise<string> {
  try {
    const h = await headers();
    return (h.get("cf-connecting-ip") ?? h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "").trim().slice(0, 64);
  } catch {
    return "";
  }
}

/** Record an event. Never throws: auditing must not break the action it records. */
export async function audit(
  actor: { id: string; name: string } | null,
  action: AuditAction,
  target?: { type: string; id?: string; label?: string },
  detail?: Record<string, unknown>,
) {
  try {
    await prisma.auditEvent.create({
      data: { actorId: actor?.id, actorName: actor?.name ?? "", action, targetType: target?.type, targetId: target?.id, targetLabel: target?.label?.slice(0, 200), detail: detail as object | undefined, ip: await clientIp() },
    });
  } catch (e) {
    console.error("audit failed", e);
  }
}
