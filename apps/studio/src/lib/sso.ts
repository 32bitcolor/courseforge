import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import type { OrgSettings, User } from "@/generated/prisma/client";
import { prisma } from "./db";
import { PUBLIC_URL } from "./mcp/server";
import { decrypt, encrypt } from "./reviews";
import { applyProvidedRole, roleForGroups, roleGroups } from "./role-groups";

/**
 * Single sign-on with OpenID Connect (authorization code + PKCE), for JumpCloud, Okta, Entra ID, Google Workspace
 * and other providers. The provider is found from its issuer URL (/.well-known/openid-configuration). Set up in
 * Admin → Single sign-on; see docs/help/single-sign-on.md.
 */

export const SSO_CALLBACK = `${PUBLIC_URL}/auth/sso/callback`;
export const SSO_START = `${PUBLIC_URL}/auth/sso/start`;
export const PENDING_COOKIE = "cf_sso";

export class SignInRefused extends Error {}

export type SsoConfig = { issuer: string; clientId: string; secret: string; authMethod: "client_secret_post" | "client_secret_basic"; scopes: string; groupsClaim: string };

/** The provider settings, when single sign-on is on and complete. */
export function ssoConfig(org: OrgSettings): SsoConfig | null {
  if (!org.ssoEnabled || !org.ssoIssuer || !org.ssoClientId || !org.ssoClientSecret) return null;
  let secret: string;
  try {
    secret = decrypt(org.ssoClientSecret);
  } catch {
    return null;
  }
  return {
    issuer: org.ssoIssuer,
    clientId: org.ssoClientId,
    secret,
    authMethod: org.ssoAuthMethod === "client_secret_basic" ? "client_secret_basic" : "client_secret_post",
    scopes: org.ssoScopes.includes("openid") ? org.ssoScopes : `openid ${org.ssoScopes}`.trim(),
    groupsClaim: org.ssoGroupsClaim || "groups",
  };
}

type Discovery = { issuer: string; authorization_endpoint: string; token_endpoint: string; jwks_uri: string; userinfo_endpoint?: string };
type Cached = { at: number; doc: Discovery; jwks: ReturnType<typeof createRemoteJWKSet> };
const cache = ((globalThis as { __cfOidc?: Map<string, Cached> }).__cfOidc ??= new Map());

/** The provider's OpenID configuration (cached for an hour). */
export async function discover(issuer: string): Promise<Cached> {
  const hit = cache.get(issuer);
  if (hit && Date.now() - hit.at < 3_600_000) return hit;
  const url = `${issuer.replace(/\/+$/, "")}/.well-known/openid-configuration`;
  const res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!res?.ok) throw new Error(`Couldn’t read the provider’s configuration at ${url}${res ? ` (HTTP ${res.status})` : ""}.`);
  const doc = (await res.json()) as Discovery;
  if (!doc.authorization_endpoint || !doc.token_endpoint || !doc.jwks_uri) throw new Error("The provider’s configuration is missing its endpoints.");
  // The issuer in the document must be the one configured (OpenID Connect Discovery §4.3), give or take a trailing slash.
  if (doc.issuer.replace(/\/+$/, "") !== issuer.replace(/\/+$/, "")) throw new Error(`The provider says its issuer is ${doc.issuer}, not ${issuer}.`);
  const entry = { at: Date.now(), doc, jwks: createRemoteJWKSet(new URL(doc.jwks_uri)) };
  cache.set(issuer, entry);
  return entry;
}

type Pending = { state: string; nonce: string; verifier: string; next: string; at: number };

/** Where to send the browser to sign in, and the sealed cookie that remembers this attempt. */
export async function beginSignIn(c: SsoConfig, next: string): Promise<{ url: string; cookie: string }> {
  const { doc } = await discover(c.issuer);
  const p: Pending = { state: randomBytes(18).toString("base64url"), nonce: randomBytes(18).toString("base64url"), verifier: randomBytes(32).toString("base64url"), next, at: Date.now() };
  const u = new URL(doc.authorization_endpoint);
  const q = { response_type: "code", client_id: c.clientId, redirect_uri: SSO_CALLBACK, scope: c.scopes, state: p.state, nonce: p.nonce, code_challenge: createHash("sha256").update(p.verifier).digest("base64url"), code_challenge_method: "S256" };
  for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
  return { url: u.toString(), cookie: encrypt(JSON.stringify(p)) };
}

export function openPending(cookie: string | undefined): Pending | null {
  if (!cookie) return null;
  try {
    const p = JSON.parse(decrypt(cookie)) as Pending;
    return Date.now() - p.at < 15 * 60_000 ? p : null;
  } catch {
    return null;
  }
}

export type Identity = { sub: string; email: string; name: string; groups: string[] | null; emailVerified: boolean | null };

/** Trade the code for tokens and check the ID token: signature, issuer, audience, expiry and nonce. */
export async function finishSignIn(c: SsoConfig, code: string, p: Pending): Promise<Identity> {
  const { doc, jwks } = await discover(c.issuer);
  const body = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: SSO_CALLBACK, code_verifier: p.verifier });
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded", accept: "application/json" };
  if (c.authMethod === "client_secret_basic") headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(c.clientId)}:${encodeURIComponent(c.secret)}`).toString("base64")}`;
  else body.set("client_id", c.clientId), body.set("client_secret", c.secret);
  const res = await fetch(doc.token_endpoint, { method: "POST", headers, body, signal: AbortSignal.timeout(15_000) });
  const tokens = (await res.json().catch(() => ({}))) as { id_token?: string; access_token?: string; error?: string; error_description?: string };
  if (!res.ok || !tokens.id_token) {
    const why = tokens.error === "invalid_client" ? "the client ID or secret is wrong, or the provider expects the secret sent another way (Admin → Single sign-on → Client authentication)" : tokens.error_description || tokens.error || `HTTP ${res.status}`;
    throw new Error(`The provider wouldn’t complete the sign-in: ${why}.`);
  }
  const verify = (keys: typeof jwks) => jwtVerify(tokens.id_token!, keys, { issuer: doc.issuer, audience: c.clientId, clockTolerance: 60 });
  // A key the cached key set doesn't match (the provider rotated keys): read its configuration and keys again, once.
  const { payload } = await verify(jwks).catch(async (e: Error & { code?: string }) => {
    if (e.code !== "ERR_JWS_SIGNATURE_VERIFICATION_FAILED" && e.code !== "ERR_JWKS_NO_MATCHING_KEY") throw e;
    cache.delete(c.issuer);
    return verify((await discover(c.issuer)).jwks);
  });
  if (payload.nonce !== p.nonce) throw new Error("The sign-in reply didn’t match this attempt (nonce).");

  let claims: JWTPayload = payload;
  // Some providers only put email and groups in the userinfo response.
  if ((!claims.email || !(c.groupsClaim in claims)) && doc.userinfo_endpoint && tokens.access_token) {
    const info = await fetch(doc.userinfo_endpoint, { headers: { authorization: `Bearer ${tokens.access_token}`, accept: "application/json" }, signal: AbortSignal.timeout(10_000) })
      .then((r) => (r.ok ? (r.json() as Promise<JWTPayload>) : null))
      .catch(() => null);
    if (info && info.sub === payload.sub) claims = { ...info, ...payload, ...(payload.email ? {} : { email: info.email, email_verified: info.email_verified }), ...(c.groupsClaim in payload ? {} : { [c.groupsClaim]: info[c.groupsClaim] }) };
  }
  const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
  if (!email) throw new SignInRefused("The provider didn’t share an email address. Ask your administrator to include the email claim (scope “email”).");
  const str = (k: string) => (typeof claims[k] === "string" ? (claims[k] as string).trim() : "");
  const name = str("name") || [str("given_name"), str("family_name")].filter(Boolean).join(" ") || str("preferred_username") || email.split("@")[0]!;
  const g = claims[c.groupsClaim];
  const groups = Array.isArray(g) ? g.filter((x): x is string => typeof x === "string") : typeof g === "string" ? g.split(/[,;]\s*/).filter(Boolean) : null;
  const ev = claims.email_verified;
  return { sub: String(payload.sub), email, name: name.slice(0, 120), groups, emailVerified: ev === undefined ? null : ev === true || ev === "true" };
}

/** The member this identity signs in as: linked before, matched by email, or created (just in time) when allowed. */
export async function accountFor(id: Identity, c: SsoConfig, org: OrgSettings): Promise<User> {
  const subject = `${c.issuer.replace(/\/+$/, "")}|${id.sub}`;
  let user = await prisma.user.findUnique({ where: { ssoSubject: subject } });
  if (!user) {
    const byEmail = await prisma.user.findFirst({ where: { email: { equals: id.email, mode: "insensitive" } } });
    if (byEmail) {
      if (byEmail.ssoSubject && byEmail.ssoSubject !== subject) throw new SignInRefused(`${id.email} is already linked to a different single sign-on identity. Ask an owner of this CourseForge for help.`);
      // Linking an existing account by email needs a provider that vouches for the address.
      if (id.emailVerified === false) throw new SignInRefused(`Your provider hasn’t verified ${id.email}, so it can’t be linked to the existing CourseForge account.`);
      user = await prisma.user.update({ where: { id: byEmail.id }, data: { ssoSubject: subject } });
    } else {
      if (!org.ssoAutoCreate) throw new SignInRefused(`There’s no CourseForge account for ${id.email}. Ask an owner of this CourseForge to add you.`);
      const mapped = id.groups ? roleForGroups(id.groups, roleGroups(org)) : null;
      user = await prisma.user.create({ data: { email: id.email, name: id.name, passwordHash: "", role: mapped ?? org.ssoDefaultRole, ssoSubject: subject } });
      return user;
    }
  }
  if (user.disabledAt) throw new SignInRefused("This account is suspended. Ask an owner of this CourseForge to reactivate it.");
  // Roles follow the provider's groups when the owner mapped any (Admin → Single sign-on).
  if (id.groups) {
    const role = await applyProvidedRole(user.id, roleForGroups(id.groups, roleGroups(org)));
    if (role && role !== user.role) user = { ...user, role };
  }
  return user;
}

/** Whether this person may sign in with a password while SSO is on. */
export function passwordAllowed(org: OrgSettings, role: string | undefined): boolean {
  return !ssoConfigured(org) || org.ssoPasswordSignIn !== "owners" || role === "OWNER";
}
export const ssoConfigured = (org: OrgSettings) => Boolean(org.ssoEnabled && org.ssoIssuer && org.ssoClientId && org.ssoClientSecret);
