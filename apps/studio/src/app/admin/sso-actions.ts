"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import type { Role } from "@/generated/prisma/client";
import { audit } from "@/lib/audit";
import { requireOwner } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { sha256, validRedirect } from "@/lib/oauth";
import { orgSettings, updateOrgSettings } from "@/lib/org";
import { encrypt } from "@/lib/reviews";
import { newScimToken, syncRoles } from "@/lib/scim";
import { discover, ssoConfigured } from "@/lib/sso";

export type SsoState = { error?: string; saved?: boolean; token?: string; replaced?: boolean; client?: { id: string; secret: string; name: string } } | undefined;

const ROLES: Role[] = ["OWNER", "EDITOR", "VIEWER"];
const groupsList = (v: FormDataEntryValue | null) => [...new Set(String(v ?? "").split(/[\n,]/).map((s) => s.trim()).filter(Boolean))].slice(0, 50).map((s) => s.slice(0, 200));

export async function saveSsoAction(_: SsoState, form: FormData): Promise<SsoState> {
  const user = await requireOwner();
  const f = (k: string) => String(form.get(k) ?? "").trim();
  const org = await orgSettings();
  const enabled = form.get("ssoEnabled") === "on";
  const issuer = f("ssoIssuer").replace(/\/+$/, "") || null;
  const clientId = f("ssoClientId") || null;
  const secret = f("ssoClientSecret");
  const defaultRole = ROLES.includes(f("ssoDefaultRole") as Role) ? (f("ssoDefaultRole") as Role) : "EDITOR";
  if (issuer && !/^https:\/\//.test(issuer) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(issuer)) return { error: "The issuer URL must start with https://." };
  if (enabled) {
    if (!issuer || !clientId || (!secret && !org.ssoClientSecret)) return { error: "To turn single sign-on on, fill in the issuer URL, client ID and client secret." };
    // Check the provider answers before anyone depends on it.
    try {
      await discover(issuer);
    } catch (e) {
      return { error: `${(e as Error).message} Check the issuer URL (for JumpCloud: https://oauth.id.jumpcloud.com/).` };
    }
  }
  const roleGroups = Object.fromEntries(ROLES.map((r) => [r, groupsList(form.get(`groups${r}`))]));
  await updateOrgSettings({
    ssoEnabled: enabled,
    ssoIssuer: issuer,
    ssoClientId: clientId,
    ...(secret && { ssoClientSecret: encrypt(secret) }),
    ssoAuthMethod: f("ssoAuthMethod") === "client_secret_basic" ? "client_secret_basic" : "client_secret_post",
    ssoScopes: (f("ssoScopes") || "openid email profile").slice(0, 300),
    ssoButtonLabel: (f("ssoButtonLabel") || "Sign in with SSO").slice(0, 60),
    ssoAutoCreate: form.get("ssoAutoCreate") === "on",
    ssoDefaultRole: defaultRole,
    ssoGroupsClaim: (f("ssoGroupsClaim") || "groups").slice(0, 100),
    roleGroups,
  });
  await audit(user, "sso.settings-changed", { type: "settings", label: "Single sign-on" }, { enabled, issuer });
  // New role mappings apply to provisioned groups straight away.
  const members = await prisma.user.findMany({ where: { scimGroups: { some: {} } }, select: { id: true } });
  await syncRoles(members.map((m) => m.id));
  revalidatePath("/admin/sso");
  revalidatePath("/login");
  return { saved: true };
}

/** Owners only, or everyone, may still sign in with a password while single sign-on is on. Saved on its own, straight away. */
export async function setPasswordSignInAction(ownersOnly: boolean): Promise<SsoState> {
  const user = await requireOwner();
  const org = await orgSettings();
  if (ownersOnly && !ssoConfigured(org)) return { error: "Turn single sign-on on first: without it, everyone needs their password." };
  const value = ownersOnly ? "owners" : "everyone";
  if (org.ssoPasswordSignIn !== value) {
    await updateOrgSettings({ ssoPasswordSignIn: value });
    await audit(user, "sso.settings-changed", { type: "settings", label: "Single sign-on" }, { passwordSignIn: value });
  }
  revalidatePath("/admin/sso");
  revalidatePath("/login");
  return { saved: true };
}

export async function createScimTokenAction(): Promise<SsoState> {
  const user = await requireOwner();
  const replaced = Boolean((await orgSettings()).scimTokenHash);
  const token = await newScimToken();
  await audit(user, "scim.token-created", { type: "settings", label: "SCIM provisioning" });
  revalidatePath("/admin/sso");
  return { token, replaced };
}

export async function revokeScimTokenAction() {
  const user = await requireOwner();
  await updateOrgSettings({ scimTokenHash: null, scimTokenPrefix: null, scimTokenCreatedAt: null });
  await audit(user, "scim.token-revoked", { type: "settings", label: "SCIM provisioning" });
  revalidatePath("/admin/sso");
}

/** An OAuth client with a secret, for an MCP gateway (JumpCloud AI Gateway and the like) that asks for a client ID and secret. */
export async function createGatewayClientAction(_: SsoState, form: FormData): Promise<SsoState> {
  const user = await requireOwner();
  const name = String(form.get("name") ?? "").trim().slice(0, 100);
  const uris = [...new Set(String(form.get("redirectUris") ?? "").split(/\s+/).map((s) => s.trim()).filter(Boolean))];
  if (!name) return { error: "Give the client a name, e.g. JumpCloud AI Gateway." };
  if (uris.length === 0 || uris.length > 10) return { error: "Add 1–10 redirect URIs (the gateway’s OAuth callback)." };
  const bad = uris.find((u) => !validRedirect(u));
  if (bad) return { error: `${bad} isn’t a valid redirect URI (use https).` };
  const secret = `cfsec_${randomBytes(30).toString("base64url")}`;
  const client = await prisma.oAuthClient.create({ data: { name, redirectUris: uris, secretHash: sha256(secret) } });
  await audit(user, "oauth-client.created", { type: "oauth-client", id: client.id, label: name }, { redirectUris: uris });
  revalidatePath("/admin/ai");
  return { client: { id: client.id, secret, name } };
}

export async function deleteGatewayClientAction(form: FormData) {
  const user = await requireOwner();
  const id = String(form.get("id") ?? "");
  const client = await prisma.oAuthClient.findFirst({ where: { id, secretHash: { not: null } } });
  if (!client) return;
  // Its tokens and codes go with it (cascade): everyone connected through it is disconnected.
  await prisma.oAuthClient.delete({ where: { id } });
  await audit(user, "oauth-client.deleted", { type: "oauth-client", id, label: client.name });
  revalidatePath("/admin/ai");
}
