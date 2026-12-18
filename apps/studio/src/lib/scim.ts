import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Prisma, ScimGroup, User } from "@/generated/prisma/client";
import { audit } from "./audit";
import { revokeSessions } from "./auth";
import { prisma } from "./db";
import { PUBLIC_URL } from "./mcp/server";
import { orgSettings } from "./org";
import { applyProvidedRole, hasRoleGroups, roleForGroups, roleGroups } from "./role-groups";

/**
 * SCIM 2.0 provisioning (RFC 7643/7644) for JumpCloud, Okta, Entra ID and other identity providers.
 * Base URL: <PUBLIC_URL>/scim/v2, with the bearer token an owner creates in Admin → Single sign-on.
 * Users become members (no password: they sign in with SSO); deactivating or deleting one suspends the
 * member and keeps their courses. Groups set roles through the role mapping (OrgSettings.roleGroups).
 */

export const SCIM_BASE = `${PUBLIC_URL}/scim/v2`;
const USER = "urn:ietf:params:scim:schemas:core:2.0:User";
const GROUP = "urn:ietf:params:scim:schemas:core:2.0:Group";
const LIST = "urn:ietf:params:scim:api:messages:2.0:ListResponse";
const ERROR = "urn:ietf:params:scim:api:messages:2.0:Error";
const PATCH = "urn:ietf:params:scim:api:messages:2.0:PatchOp";
const ACTOR = { id: "scim", name: "Identity provider (SCIM)" };

export class ScimError extends Error {
  constructor(public status: number, message: string, public scimType?: string) {
    super(message);
  }
}

export const scimJson = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": "application/scim+json", "cache-control": "no-store", ...extra } });
export const scimError = (e: ScimError) => scimJson({ schemas: [ERROR], status: String(e.status), detail: e.message, ...(e.scimType && { scimType: e.scimType }) }, e.status);

// ── Token ────────────────────────────────────────────────────────────────────────────────────────────

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export async function newScimToken(): Promise<string> {
  const token = `cfscim_${randomBytes(30).toString("base64url")}`;
  await prisma.orgSettings.upsert({ where: { id: "org" }, create: { id: "org", scimTokenHash: sha(token), scimTokenPrefix: token.slice(0, 12), scimTokenCreatedAt: new Date() }, update: { scimTokenHash: sha(token), scimTokenPrefix: token.slice(0, 12), scimTokenCreatedAt: new Date() } });
  return token;
}

export async function scimAuthorized(header: string | null): Promise<boolean> {
  const token = /^Bearer\s+(.+)$/i.exec(header ?? "")?.[1]?.trim();
  const org = await prisma.orgSettings.findUnique({ where: { id: "org" }, select: { scimTokenHash: true } });
  if (!token || !org?.scimTokenHash) return false;
  const a = Buffer.from(sha(token)), b = Buffer.from(org.scimTokenHash);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ── Resources ────────────────────────────────────────────────────────────────────────────────────────

type UserRow = User & { scimGroups?: Pick<ScimGroup, "id" | "displayName">[] };
type GroupRow = ScimGroup & { members?: Pick<User, "id" | "email">[] };

function splitName(name: string) {
  const parts = name.trim().split(/\s+/);
  return { givenName: parts.length > 1 ? parts.slice(0, -1).join(" ") : parts[0] ?? "", familyName: parts.length > 1 ? parts.at(-1)! : "" };
}

export function userResource(u: UserRow) {
  return {
    schemas: [USER],
    id: u.id,
    ...(u.scimExternalId && { externalId: u.scimExternalId }),
    userName: u.email,
    name: { formatted: u.name, ...splitName(u.name) },
    displayName: u.name,
    emails: [{ value: u.email, type: "work", primary: true }],
    active: !u.disabledAt,
    groups: (u.scimGroups ?? []).map((g) => ({ value: g.id, display: g.displayName, $ref: `${SCIM_BASE}/Groups/${g.id}` })),
    // Not standard SCIM, but handy to see in the provider's logs.
    "urn:courseforge:params:scim:schemas:extension:2.0:User": { role: u.role.toLowerCase() },
    meta: { resourceType: "User", created: u.createdAt.toISOString(), lastModified: (u.lastActiveAt ?? u.createdAt).toISOString(), location: `${SCIM_BASE}/Users/${u.id}` },
  };
}

export function groupResource(g: GroupRow, withMembers = true) {
  return {
    schemas: [GROUP],
    id: g.id,
    ...(g.externalId && { externalId: g.externalId }),
    displayName: g.displayName,
    ...(withMembers && { members: (g.members ?? []).map((m) => ({ value: m.id, display: m.email, $ref: `${SCIM_BASE}/Users/${m.id}` })) }),
    meta: { resourceType: "Group", created: g.createdAt.toISOString(), lastModified: g.updatedAt.toISOString(), location: `${SCIM_BASE}/Groups/${g.id}` },
  };
}

export const listResponse = (resources: unknown[], total: number, startIndex: number) => ({ schemas: [LIST], totalResults: total, startIndex, itemsPerPage: resources.length, Resources: resources });

// ── Filters: `attr eq "value"` (what provisioning clients send), optionally joined with `and` ───────

type Clause = { attr: string; value: string };

export function parseFilter(filter: string | null): Clause[] {
  if (!filter?.trim()) return [];
  return filter.split(/\s+and\s+/i).map((part) => {
    const m = /^\s*([\w.:]+(?:\[type eq "?\w+"?\])?(?:\.\w+)?)\s+eq\s+"((?:[^"\\]|\\.)*)"\s*$/i.exec(part);
    if (!m) throw new ScimError(400, `Unsupported filter: ${part.trim()}. Use attribute eq "value".`, "invalidFilter");
    return { attr: m[1]!.toLowerCase().replace(/^urn:ietf:params:scim:schemas:core:2\.0:(user|group):/, ""), value: m[2]!.replace(/\\(.)/g, "$1") };
  });
}

export function userWhere(clauses: Clause[]): Prisma.UserWhereInput {
  const and: Prisma.UserWhereInput[] = [];
  for (const { attr, value } of clauses) {
    if (attr === "username" || /^emails(\[type eq "?work"?\])?(\.value)?$/.test(attr)) and.push({ email: { equals: value, mode: "insensitive" } });
    else if (attr === "externalid") and.push({ scimExternalId: value });
    else if (attr === "id") and.push({ id: value });
    else if (attr === "active") and.push(value === "true" ? { disabledAt: null } : { disabledAt: { not: null } });
    else throw new ScimError(400, `Can't filter users by ${attr}.`, "invalidFilter");
  }
  return { AND: and };
}

export function groupWhere(clauses: Clause[]): Prisma.ScimGroupWhereInput {
  const and: Prisma.ScimGroupWhereInput[] = [];
  for (const { attr, value } of clauses) {
    if (attr === "displayname") and.push({ displayName: { equals: value, mode: "insensitive" } });
    else if (attr === "externalid") and.push({ externalId: value });
    else if (attr === "id") and.push({ id: value });
    else if (attr === "members.value" || attr === "members") and.push({ members: { some: { id: value } } });
    else throw new ScimError(400, `Can't filter groups by ${attr}.`, "invalidFilter");
  }
  return { AND: and };
}

// ── Users ────────────────────────────────────────────────────────────────────────────────────────────

type ScimUserInput = { userName?: unknown; externalId?: unknown; active?: unknown; displayName?: unknown; name?: { givenName?: unknown; familyName?: unknown; formatted?: unknown }; emails?: unknown };

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const bool = (v: unknown) => (typeof v === "boolean" ? v : typeof v === "string" ? v.toLowerCase() === "true" : undefined);

function emailOf(body: ScimUserInput): string {
  const emails = Array.isArray(body.emails) ? (body.emails as { value?: unknown; primary?: unknown; type?: unknown }[]) : [];
  const primary = emails.find((e) => e.primary === true) ?? emails.find((e) => e.type === "work") ?? emails[0];
  const fromUserName = str(body.userName).includes("@") ? str(body.userName) : "";
  return (fromUserName || str(primary?.value)).toLowerCase().slice(0, 320);
}

function nameOf(body: ScimUserInput, fallback: string): string {
  const n = body.name ?? {};
  return (str(n.formatted) || [str(n.givenName), str(n.familyName)].filter(Boolean).join(" ") || str(body.displayName) || fallback).slice(0, 120);
}

const withGroups = { scimGroups: { select: { id: true, displayName: true } } } as const;

export async function getUser(id: string) {
  const u = await prisma.user.findUnique({ where: { id }, include: withGroups });
  if (!u) throw new ScimError(404, "No such user.");
  return u;
}

export async function createUser(body: ScimUserInput) {
  const email = emailOf(body);
  if (!email.includes("@")) throw new ScimError(400, "userName (or a primary email) must be an email address.", "invalidValue");
  const externalId = str(body.externalId) || null;
  const active = bool(body.active) ?? true;
  const existing = await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } } });
  if (existing) {
    if (existing.scimManaged && existing.scimExternalId && externalId && existing.scimExternalId !== externalId) throw new ScimError(409, `${email} is already provisioned for another identity.`, "uniqueness");
    // An existing member (e.g. added by hand before provisioning was set up) is taken over rather than refused.
    const u = await prisma.user.update({ where: { id: existing.id }, data: { scimManaged: true, scimExternalId: externalId ?? existing.scimExternalId, name: nameOf(body, existing.name) }, include: withGroups });
    await setActive(u, active);
    return { user: await getUser(u.id), created: false };
  }
  const org = await orgSettings();
  const u = await prisma.user.create({ data: { email, name: nameOf(body, email.split("@")[0]!), passwordHash: "", role: org.ssoDefaultRole, scimManaged: true, scimExternalId: externalId, disabledAt: active ? null : new Date() } });
  await audit(ACTOR, "member.added", { type: "user", id: u.id, label: email }, { via: "scim", role: u.role });
  return { user: await getUser(u.id), created: true };
}

async function setActive(u: User, active: boolean) {
  if (active && u.disabledAt) {
    await prisma.user.update({ where: { id: u.id }, data: { disabledAt: null } });
    await audit(ACTOR, "member.reactivated", { type: "user", id: u.id, label: u.email }, { via: "scim" });
  } else if (!active && !u.disabledAt) {
    if (u.role === "OWNER" && (await prisma.user.count({ where: { role: "OWNER", disabledAt: null, id: { not: u.id } } })) === 0)
      throw new ScimError(400, `${u.email} is the last active owner of this CourseForge, so it can't be deactivated. Make someone else an owner first.`, "mutability");
    await prisma.user.update({ where: { id: u.id }, data: { disabledAt: new Date() } });
    await revokeSessions(u.id);
    await audit(ACTOR, "member.suspended", { type: "user", id: u.id, label: u.email }, { via: "scim" });
  }
}

async function changeEmail(u: User, email: string) {
  if (!email || email === u.email) return;
  if (!email.includes("@")) throw new ScimError(400, "userName must be an email address.", "invalidValue");
  const clash = await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" }, id: { not: u.id } } });
  if (clash) throw new ScimError(409, `${email} already belongs to another member.`, "uniqueness");
  await prisma.user.update({ where: { id: u.id }, data: { email } });
}

export async function replaceUser(id: string, body: ScimUserInput) {
  const u = await getUser(id);
  await changeEmail(u, emailOf(body));
  await prisma.user.update({ where: { id }, data: { name: nameOf(body, u.name), scimManaged: true, ...(body.externalId !== undefined && { scimExternalId: str(body.externalId) || null }) } });
  const active = bool(body.active);
  if (active !== undefined) await setActive(u, active);
  await audit(ACTOR, "member.updated", { type: "user", id, label: u.email }, { via: "scim" });
  return getUser(id);
}

type Op = { op?: unknown; path?: unknown; value?: unknown };

export async function patchUser(id: string, body: { schemas?: unknown; Operations?: unknown }) {
  const ops = Array.isArray(body.Operations) ? (body.Operations as Op[]) : null;
  if (!ops) throw new ScimError(400, `Send a ${PATCH} with Operations.`, "invalidSyntax");
  const u = await getUser(id);
  const next: ScimUserInput & { "name.givenName"?: unknown; "name.familyName"?: unknown } = { name: { givenName: splitName(u.name).givenName, familyName: splitName(u.name).familyName } };
  let active: boolean | undefined, email: string | undefined, externalId: string | null | undefined, nameTouched = false, displayName: string | undefined;
  const apply = (path: string, value: unknown) => {
    const p = path.toLowerCase();
    if (p === "active") active = bool(value);
    else if (p === "username") email = str(value).toLowerCase();
    else if (p === "externalid") externalId = str(value) || null;
    else if (p === "displayname") displayName = str(value);
    else if (p === "name.givenname") (next.name!.givenName = str(value)), (nameTouched = true);
    else if (p === "name.familyname") (next.name!.familyName = str(value)), (nameTouched = true);
    else if (p === "name.formatted") (next.name!.formatted = str(value)), (nameTouched = true);
    else if (p === "name" && value && typeof value === "object") Object.entries(value).forEach(([k, v]) => apply(`name.${k}`, v));
    else if (/^emails(\[.*\])?(\.value)?$/.test(p)) {
      const v = Array.isArray(value) ? emailOf({ emails: value }) : str(value).toLowerCase();
      if (v) email = v;
    }
    // Other attributes (title, phone numbers, enterprise extension…) aren't stored: ignored, as the RFC allows.
  };
  for (const op of ops) {
    const kind = str(op.op).toLowerCase();
    if (!["add", "replace", "remove"].includes(kind)) throw new ScimError(400, `Unsupported op ${String(op.op)}.`, "invalidSyntax");
    const path = str(op.path);
    if (kind === "remove") {
      if (path.toLowerCase() === "externalid") externalId = null;
      continue;
    }
    if (path) apply(path, op.value);
    else if (op.value && typeof op.value === "object") for (const [k, v] of Object.entries(op.value as object)) apply(k, v);
  }
  if (email) await changeEmail(u, email);
  const name = nameTouched ? nameOf(next, u.name) : displayName || undefined;
  await prisma.user.update({ where: { id }, data: { scimManaged: true, ...(name && { name }), ...(externalId !== undefined && { scimExternalId: externalId }) } });
  if (active !== undefined) await setActive(u, active);
  if (email || name || externalId !== undefined) await audit(ACTOR, "member.updated", { type: "user", id, label: email ?? u.email }, { via: "scim" });
  return getUser(id);
}

/** DELETE suspends: the member's courses stay, and an owner can remove the account in Admin → Members. */
export async function deleteUser(id: string) {
  const u = await getUser(id);
  await setActive(u, false);
  await prisma.user.update({ where: { id }, data: { scimGroups: { set: [] } } });
}

// ── Groups ───────────────────────────────────────────────────────────────────────────────────────────

const withMembers = { members: { select: { id: true, email: true } } } as const;

export async function getGroup(id: string) {
  const g = await prisma.scimGroup.findUnique({ where: { id }, include: withMembers });
  if (!g) throw new ScimError(404, "No such group.");
  return g;
}

const memberIds = (v: unknown) => (Array.isArray(v) ? v : v ? [v] : []).map((m) => str((m as { value?: unknown })?.value)).filter(Boolean);

async function existingUsers(ids: string[]) {
  return (await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true } })).map((u) => u.id);
}

export async function createGroup(body: { displayName?: unknown; externalId?: unknown; members?: unknown }) {
  const displayName = str(body.displayName).slice(0, 200);
  if (!displayName) throw new ScimError(400, "displayName is required.", "invalidValue");
  if (await prisma.scimGroup.findFirst({ where: { displayName: { equals: displayName, mode: "insensitive" } } })) throw new ScimError(409, `A group named ${displayName} already exists.`, "uniqueness");
  const ids = await existingUsers(memberIds(body.members));
  const g = await prisma.scimGroup.create({ data: { displayName, externalId: str(body.externalId) || null, members: { connect: ids.map((id) => ({ id })) } }, include: withMembers });
  await syncRoles(ids);
  return g;
}

export async function replaceGroup(id: string, body: { displayName?: unknown; externalId?: unknown; members?: unknown }) {
  const before = await getGroup(id);
  const ids = await existingUsers(memberIds(body.members));
  await prisma.scimGroup.update({ where: { id }, data: { displayName: str(body.displayName) || before.displayName, ...(body.externalId !== undefined && { externalId: str(body.externalId) || null }), members: { set: ids.map((m) => ({ id: m })) } } });
  await syncRoles([...new Set([...ids, ...before.members.map((m) => m.id)])]);
  return getGroup(id);
}

export async function patchGroup(id: string, body: { Operations?: unknown }) {
  const ops = Array.isArray(body.Operations) ? (body.Operations as Op[]) : null;
  if (!ops) throw new ScimError(400, `Send a ${PATCH} with Operations.`, "invalidSyntax");
  const before = await getGroup(id);
  const touched = new Set<string>();
  let displayName: string | undefined, externalId: string | null | undefined;
  for (const op of ops) {
    const kind = str(op.op).toLowerCase();
    const path = str(op.path);
    const filtered = /^members\[value eq "([^"]+)"\]$/i.exec(path)?.[1];
    if (kind === "add" || kind === "replace") {
      if (path.toLowerCase() === "members") {
        const ids = await existingUsers(memberIds(op.value));
        if (kind === "replace") before.members.forEach((m) => touched.add(m.id));
        await prisma.scimGroup.update({ where: { id }, data: { members: kind === "replace" ? { set: ids.map((m) => ({ id: m })) } : { connect: ids.map((m) => ({ id: m })) } } });
        ids.forEach((m) => touched.add(m));
      } else if (path.toLowerCase() === "displayname") displayName = str(op.value);
      else if (path.toLowerCase() === "externalid") externalId = str(op.value) || null;
      else if (!path && op.value && typeof op.value === "object") {
        const v = op.value as { displayName?: unknown; externalId?: unknown; members?: unknown };
        if (v.displayName !== undefined) displayName = str(v.displayName);
        if (v.externalId !== undefined) externalId = str(v.externalId) || null;
        if (v.members !== undefined) {
          const ids = await existingUsers(memberIds(v.members));
          await prisma.scimGroup.update({ where: { id }, data: { members: { connect: ids.map((m) => ({ id: m })) } } });
          ids.forEach((m) => touched.add(m));
        }
      }
    } else if (kind === "remove") {
      const ids = filtered ? [filtered] : path.toLowerCase() === "members" ? (op.value ? memberIds(op.value) : before.members.map((m) => m.id)) : [];
      if (ids.length) await prisma.scimGroup.update({ where: { id }, data: { members: { disconnect: ids.map((m) => ({ id: m })) } } });
      ids.forEach((m) => touched.add(m));
    } else throw new ScimError(400, `Unsupported op ${String(op.op)}.`, "invalidSyntax");
  }
  if (displayName || externalId !== undefined) await prisma.scimGroup.update({ where: { id }, data: { ...(displayName && { displayName }), ...(externalId !== undefined && { externalId }) } });
  // A rename can change which role a group maps to, for everyone in it.
  if (displayName) before.members.forEach((m) => touched.add(m.id));
  await syncRoles([...touched]);
  return getGroup(id);
}

export async function deleteGroup(id: string) {
  const g = await getGroup(id);
  await prisma.scimGroup.delete({ where: { id } });
  await syncRoles(g.members.map((m) => m.id));
}

/** Roles follow SCIM group membership when the owner mapped groups to roles (unmapped members keep theirs). */
export async function syncRoles(userIds: string[]) {
  if (!userIds.length) return;
  const map = roleGroups(await orgSettings());
  if (!hasRoleGroups(map)) return;
  const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true, role: true, scimGroups: { select: { displayName: true } } } });
  for (const u of users) {
    const role = await applyProvidedRole(u.id, roleForGroups(u.scimGroups.map((g) => g.displayName), map));
    if (role && role !== u.role) await audit(ACTOR, "member.role-changed", { type: "user", id: u.id, label: u.email }, { via: "scim", from: u.role, to: role });
  }
}

// ── Discovery ───────────────────────────────────────────────────────────────────────────────────────

export const serviceProviderConfig = () => ({
  schemas: ["urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig"],
  documentationUri: `${PUBLIC_URL}/help/single-sign-on`,
  patch: { supported: true },
  bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
  filter: { supported: true, maxResults: 200 },
  changePassword: { supported: false },
  sort: { supported: false },
  etag: { supported: false },
  authenticationSchemes: [{ type: "oauthbearertoken", name: "Bearer token", description: "The token from Admin → Single sign-on → Provisioning (SCIM).", primary: true }],
  meta: { resourceType: "ServiceProviderConfig", location: `${SCIM_BASE}/ServiceProviderConfig` },
});

export const resourceTypes = () => [
  { schemas: ["urn:ietf:params:scim:schemas:core:2.0:ResourceType"], id: "User", name: "User", endpoint: "/Users", schema: USER, meta: { resourceType: "ResourceType", location: `${SCIM_BASE}/ResourceTypes/User` } },
  { schemas: ["urn:ietf:params:scim:schemas:core:2.0:ResourceType"], id: "Group", name: "Group", endpoint: "/Groups", schema: GROUP, meta: { resourceType: "ResourceType", location: `${SCIM_BASE}/ResourceTypes/Group` } },
];

const attr = (name: string, type: string, extra: object = {}) => ({ name, type, multiValued: false, required: false, caseExact: false, mutability: "readWrite", returned: "default", uniqueness: "none", ...extra });
export const schemas = () => [
  {
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:Schema"],
    id: USER,
    name: "User",
    attributes: [
      attr("userName", "string", { required: true, uniqueness: "server" }),
      attr("name", "complex", { subAttributes: [attr("givenName", "string"), attr("familyName", "string"), attr("formatted", "string")] }),
      attr("displayName", "string"),
      attr("emails", "complex", { multiValued: true, subAttributes: [attr("value", "string"), attr("type", "string"), attr("primary", "boolean")] }),
      attr("active", "boolean"),
      attr("groups", "complex", { multiValued: true, mutability: "readOnly" }),
    ],
    meta: { resourceType: "Schema", location: `${SCIM_BASE}/Schemas/${USER}` },
  },
  {
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:Schema"],
    id: GROUP,
    name: "Group",
    attributes: [attr("displayName", "string", { required: true }), attr("members", "complex", { multiValued: true, subAttributes: [attr("value", "string"), attr("display", "string")] })],
    meta: { resourceType: "Schema", location: `${SCIM_BASE}/Schemas/${GROUP}` },
  },
];
