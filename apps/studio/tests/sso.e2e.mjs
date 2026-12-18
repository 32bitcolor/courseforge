// Single sign-on, SCIM provisioning and MCP gateway clients, end to end, against a stand-in OpenID Connect
// provider started here (discovery, authorize, token with client_secret_post/basic and PKCE, JWKS, userinfo):
// an owner sets SSO up in Admin → Single sign-on (the provider is checked on save) → the login page offers it →
// a first sign-in creates the account, with its role from the groups claim → a returning person is matched →
// a wrong secret, a suspended member and "owners only" password sign-in are refused clearly → SCIM: token,
// discovery, create (and take over an existing member), filters, PATCH/PUT, deactivate (signs them out; the
// last owner can't be), groups set roles, DELETE suspends → a gateway client with a secret (JumpCloud's AI Gateway
// style) completes OAuth without PKCE, a wrong secret is refused, and the token works on /mcp with 2025-06-18.
// Usage: node tests/sso.e2e.mjs (studio on :3100 with PUBLIC_URL=http://localhost:3100; DATABASE_URL as the studio's)
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import pg from "pg";

const base = process.env.STUDIO_URL ?? "http://localhost:3100";
const OWNER = { email: process.env.OWNER_EMAIL ?? "owner@courseforge.local", password: process.env.OWNER_PASSWORD ?? "dev-password-123" };
const db = new pg.Client({ connectionString: process.env.DATABASE_URL ?? "postgresql://courseforge:courseforge@localhost:5433/courseforge" });
await db.connect();
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? "✓" : "✗"} ${msg}`); if (!ok) failures++; };
const axe = async (page, label) => {
  const v = (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations;
  check(v.length === 0, `${label}: no axe violations${v.length ? ` (${v.map((x) => `${x.id}: ${x.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")}`).join("; ")})` : ""}`);
};
const stamp = Date.now().toString(36).slice(-5);

/* ---- the stand-in provider ---------------------------------------------------------------------------- */
const IDP_PORT = 4710;
const ISSUER = `http://localhost:${IDP_PORT}`;
const CLIENT = { id: `cf-${stamp}`, secret: `s3cret-${stamp}` };
const { publicKey, privateKey } = await generateKeyPair("RS256");
const jwk = { ...(await exportJWK(publicKey)), kid: `k-${stamp}`, alg: "RS256", use: "sig" };
// Who the provider signs in next (the test sets it), and what it saw.
let who = null;
const codes = new Map();
const seen = { tokenAuth: [] };
const idp = createServer(async (req, res) => {
  const url = new URL(req.url, ISSUER);
  const send = (status, body, headers = {}) => (res.writeHead(status, { "content-type": "application/json", ...headers }), res.end(JSON.stringify(body)));
  if (url.pathname === "/.well-known/openid-configuration")
    return send(200, { issuer: ISSUER, authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/token`, jwks_uri: `${ISSUER}/jwks`, userinfo_endpoint: `${ISSUER}/userinfo`, response_types_supported: ["code"], subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"] });
  if (url.pathname === "/jwks") return send(200, { keys: [jwk] });
  if (url.pathname === "/authorize") {
    const q = url.searchParams;
    const code = randomBytes(12).toString("hex");
    codes.set(code, { who, nonce: q.get("nonce"), challenge: q.get("code_challenge"), redirect: q.get("redirect_uri"), clientId: q.get("client_id"), scope: q.get("scope") });
    const back = new URL(q.get("redirect_uri"));
    back.searchParams.set("code", code);
    back.searchParams.set("state", q.get("state"));
    return res.writeHead(302, { location: back.toString() }), res.end();
  }
  if (url.pathname === "/token" && req.method === "POST") {
    let raw = "";
    for await (const c of req) raw += c;
    const p = new URLSearchParams(raw);
    const basic = /^Basic (.+)$/.exec(req.headers.authorization ?? "")?.[1];
    const [bid, bsecret] = basic ? Buffer.from(basic, "base64").toString().split(":").map(decodeURIComponent) : [];
    seen.tokenAuth.push(basic ? "basic" : p.get("client_secret") ? "post" : "none");
    if ((bid ?? p.get("client_id")) !== CLIENT.id || (bsecret ?? p.get("client_secret")) !== CLIENT.secret) return send(401, { error: "invalid_client" });
    const c = codes.get(p.get("code"));
    codes.delete(p.get("code"));
    if (!c) return send(400, { error: "invalid_grant" });
    if (createHash("sha256").update(p.get("code_verifier") ?? "").digest("base64url") !== c.challenge) return send(400, { error: "invalid_grant", error_description: "PKCE" });
    const claims = { email: c.who.email, name: c.who.name, ...(c.who.groups && { groups: c.who.groups }), ...(c.who.extra ?? {}) };
    const id_token = await new SignJWT({ ...claims, nonce: c.nonce }).setProtectedHeader({ alg: "RS256", kid: `k-${stamp}` }).setIssuer(ISSUER).setAudience(CLIENT.id).setSubject(c.who.sub).setIssuedAt().setExpirationTime("5m").sign(privateKey);
    return send(200, { access_token: `at-${c.who.sub}`, token_type: "Bearer", expires_in: 300, id_token });
  }
  if (url.pathname === "/userinfo") return send(200, { sub: "unused" });
  send(404, { error: "not found" });
});
await new Promise((r) => idp.listen(IDP_PORT, "127.0.0.1", r));

/* ---- a stand-in gateway callback (JumpCloud's would be https://console.jumpcloud.com/…/callback) ------- */
const GW_PORT = 4711;
const GW_CALLBACK = `http://localhost:${GW_PORT}/userconsole/mcp/servers/callback`;
let gwHit = null;
const gw = createServer((req, res) => ((gwHit = new URL(req.url, `http://localhost:${GW_PORT}`)), res.writeHead(200, { "content-type": "text/plain" }), res.end("gateway callback")));
await new Promise((r) => gw.listen(GW_PORT, "127.0.0.1", r));

/* ---- clean slate ---------------------------------------------------------------------------------------- */
await db.query(`DELETE FROM "User" WHERE email LIKE '%@sso-${stamp}.test' OR email LIKE '%@sso-e2e.test'`);
await db.query(`DELETE FROM "ScimGroup"`);
await db.query(`DELETE FROM "OAuthClient" WHERE name LIKE 'E2E gateway%'`);
await db.query(`UPDATE "OrgSettings" SET "ssoEnabled"=false, "ssoIssuer"=NULL, "ssoClientId"=NULL, "ssoClientSecret"=NULL, "ssoPasswordSignIn"='everyone', "roleGroups"='{}', "scimTokenHash"=NULL, "ssoAutoCreate"=true, "ssoDefaultRole"='EDITOR'`);
const D = `sso-${stamp}.test`;

const browser = await chromium.launch();
const newPage = async () => { const p = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); await p.emulateMedia({ reducedMotion: "reduce" }); return p; };
const passwordSignIn = async (p, email, password, query = "") => {
  await p.goto(`${base}/login${query}`);
  await p.fill("#email", email); await p.fill("#password", password); await p.click("form button:has-text('Sign in')");
  await p.waitForFunction(() => !location.pathname.startsWith("/login") || document.querySelector("form [role=alert]"), null, { timeout: 15_000 });
  return !p.url().includes("/login");
};
const role = async (email) => (await db.query(`SELECT role, "disabledAt" FROM "User" WHERE email=$1`, [email])).rows[0];

/* ---- the owner sets SSO up ------------------------------------------------------------------------------ */
const admin = await newPage();
check(await passwordSignIn(admin, OWNER.email, OWNER.password), "the owner signs in with a password");
await admin.goto(`${base}/admin/sso`);
check(await admin.getByRole("heading", { name: "Single sign-on", level: 1 }).isVisible(), "Admin → Single sign-on opens");
check((await admin.getByText(`${base}/auth/sso/callback`).count()) > 0 && (await admin.getByText(`${base}/auth/sso/start`).count()) > 0, "it shows the redirect URI and login URL for the provider");
await axe(admin, "Admin → Single sign-on");
// A wrong issuer is caught on save.
await admin.fill("#sso-issuer", "http://localhost:4799");
await admin.fill("#sso-client", CLIENT.id);
await admin.fill("#sso-secret", CLIENT.secret);
await admin.check("input[name=ssoEnabled]");
await admin.click("button:has-text('Save')");
await admin.locator("main [role=alert]").first().waitFor({ timeout: 15_000 });
check(/configuration/i.test(await admin.locator("main [role=alert]").first().innerText()), "an issuer that doesn't answer is refused on save");
await admin.fill("#sso-issuer", ISSUER);
await admin.fill("#sso-secret", CLIENT.secret);
await admin.fill("#sso-label", "Sign in with JumpCloud");
await admin.selectOption("select[name=ssoDefaultRole]", "VIEWER");
await admin.fill("#groups-OWNER", "CF Admins");
await admin.fill("#groups-EDITOR", "Instructional Design\nCourse Authors");
await admin.click("button:has-text('Save')");
await admin.getByRole("status").filter({ hasText: "Saved" }).waitFor({ timeout: 15_000 });
const org = (await db.query(`SELECT "ssoEnabled", "ssoClientSecret", "roleGroups" FROM "OrgSettings"`)).rows[0];
check(org.ssoEnabled && org.ssoClientSecret && !org.ssoClientSecret.includes(CLIENT.secret), "SSO is on, and the client secret is stored encrypted");
check(JSON.stringify(org.roleGroups.EDITOR) === JSON.stringify(["Instructional Design", "Course Authors"]), "the role mapping is saved");

/* ---- signing in ----------------------------------------------------------------------------------------- */
const ssoSignIn = async (p, person, next = "") => {
  who = person;
  await p.goto(`${base}/login${next}`);
  await p.getByRole("link", { name: "Sign in with JumpCloud" }).click();
  await p.waitForURL((u) => !u.pathname.startsWith("/auth/") && !u.href.startsWith(ISSUER), { timeout: 20_000 });
  return p;
};
const ada = { sub: `ada-${stamp}`, email: `ada@${D}`, name: "Ada Lovelace", groups: ["Everyone", "Instructional Design"] };
let p1 = await newPage();
await p1.goto(`${base}/login`);
check(await p1.getByRole("link", { name: "Sign in with JumpCloud" }).isVisible(), "the login page offers single sign-on with the owner's label");
check(await p1.locator("#password").isVisible(), "password sign-in is still there (allowed for everyone)");
await axe(p1, "login with SSO");
await ssoSignIn(p1, ada, "?next=%2Fadmin");
const adaRow = await role(ada.email);
check(adaRow?.role === "EDITOR", `a first sign-in creates the account, with the role from the groups claim (${adaRow?.role})`);
check(new URL(p1.url()).pathname === "/", `an editor asking for /admin lands on the dashboard (${new URL(p1.url()).pathname})`);
check(seen.tokenAuth.at(-1) === "post", "the secret goes to the provider as client_secret_post (JumpCloud's way)");
const viewer = { sub: `vic-${stamp}`, email: `vic@${D}`, name: "Vic Viewer", groups: ["Everyone"] };
await ssoSignIn(await newPage(), viewer);
check((await role(viewer.email))?.role === "VIEWER", "someone in no mapped group gets the default role (viewer)");
// The same person again, now promoted in the provider.
p1 = await ssoSignIn(await newPage(), { ...ada, groups: ["CF Admins"] });
check((await role(ada.email))?.role === "OWNER", "a returning person is matched by subject, and their role follows their groups");
p1 = await ssoSignIn(await newPage(), { ...ada, groups: ["Instructional Design"] });
check((await db.query(`SELECT count(*)::int n FROM "User" WHERE email=$1`, [ada.email])).rows[0].n === 1, "no duplicate account on later sign-ins");
// An existing member (added by hand) is linked by email on their first SSO sign-in.
await db.query(`INSERT INTO "User"(id, email, name, "passwordHash", role) VALUES ($1, $2, 'Old Hand', '', 'EDITOR')`, [`old-${stamp}`, `old@${D}`]);
await ssoSignIn(await newPage(), { sub: `old-${stamp}`, email: `old@${D}`, name: "Old Hand", groups: [] });
check((await db.query(`SELECT "ssoSubject" FROM "User" WHERE email=$1`, [`old@${D}`])).rows[0].ssoSubject === `${ISSUER}|old-${stamp}`, "an existing member is linked by email");
// …but not when the provider says the address isn't verified.
await db.query(`INSERT INTO "User"(id, email, name, "passwordHash", role) VALUES ($1, $2, 'Unverified', '', 'EDITOR')`, [`unv-${stamp}`, `unv@${D}`]);
const pu = await ssoSignIn(await newPage(), { sub: `unv-${stamp}`, email: `unv@${D}`, name: "X", extra: { email_verified: false } });
check(pu.url().includes("/login") && /verified/i.test(await pu.locator("main [role=alert]").first().innerText()), "an unverified email isn't linked to an existing account");

/* ---- refusals -------------------------------------------------------------------------------------------- */
await db.query(`UPDATE "User" SET "disabledAt"=now() WHERE email=$1`, [viewer.email]);
const ps = await ssoSignIn(await newPage(), viewer);
check(ps.url().includes("/login") && /suspended/i.test(await ps.locator("main [role=alert]").first().innerText()), "a suspended member can't sign in with SSO");
await db.query(`UPDATE "User" SET "disabledAt"=NULL WHERE email=$1`, [viewer.email]);
await db.query(`UPDATE "OrgSettings" SET "ssoAutoCreate"=false`);
const pn = await ssoSignIn(await newPage(), { sub: `new-${stamp}`, email: `new@${D}`, name: "New Person" });
check(pn.url().includes("/login") && /no CourseForge account/i.test(await pn.locator("main [role=alert]").first().innerText()), "with account creation off, an unknown person is told to ask an owner");
await db.query(`UPDATE "OrgSettings" SET "ssoAutoCreate"=true`);
const wrongSecret = (await db.query(`SELECT "ssoClientSecret" FROM "OrgSettings"`)).rows[0].ssoClientSecret;
await admin.goto(`${base}/admin/sso`);
await admin.fill("#sso-secret", "wrong-secret");
await admin.click("button:has-text('Save')");
await admin.getByRole("status").filter({ hasText: "Saved" }).waitFor({ timeout: 15_000 });
const pw = await ssoSignIn(await newPage(), ada);
check(pw.url().includes("/login") && /client ID or secret is wrong/i.test(await pw.locator("main [role=alert]").first().innerText()), "a wrong client secret explains itself on the login page");
await db.query(`UPDATE "OrgSettings" SET "ssoClientSecret"=$1`, [wrongSecret]);
check((await db.query(`SELECT count(*)::int n FROM "AuditEvent" WHERE action='auth.sso-failed' AND at > now() - interval '5 minutes'`)).rows[0].n >= 3, "refused sign-ins are in the audit log");

/* ---- password sign-in for owners only --------------------------------------------------------------------- */
await admin.goto(`${base}/admin/sso`);
const pwSwitch = admin.getByRole("switch", { name: /Only owners can sign in with a password/ });
check((await pwSwitch.isEnabled()) && !(await pwSwitch.isChecked()), "the password switch is available once SSO is on, and starts off");
await pwSwitch.check({ force: true });
await admin.getByRole("status").filter({ hasText: "Saved" }).waitFor({ timeout: 15_000 });
check((await db.query(`SELECT "ssoPasswordSignIn" v FROM "OrgSettings"`)).rows[0].v === "owners", "flipping the switch saves owners-only straight away");
check((await db.query(`SELECT count(*)::int n FROM "AuditEvent" WHERE action='sso.settings-changed' AND detail->>'passwordSignIn'='owners' AND at > now() - interval '5 minutes'`)).rows[0].n >= 1, "the change is in the audit log");
await admin.reload();
check(await admin.getByRole("switch", { name: /Only owners can sign in with a password/ }).isChecked(), "the switch stays on after a reload");
const axeSso = await new AxeBuilder({ page: admin }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
check(axeSso.violations.length === 0, `axe: single sign-on, switch on${axeSso.violations.length ? ` → ${axeSso.violations.map((v) => v.id).join("; ")}` : ""}`);
const lp = await newPage();
await lp.goto(`${base}/login`);
check(!(await lp.locator("#password").count()) && (await lp.getByRole("link", { name: "Sign in with a password" }).isVisible()), "with passwords for owners only, the form is tucked behind a link");
await db.query(`UPDATE "User" SET "passwordHash"=(SELECT "passwordHash" FROM "User" WHERE email=$1) WHERE email=$2`, [OWNER.email, `old@${D}`]);
check(!(await passwordSignIn(lp, `old@${D}`, OWNER.password, "?password=1")) && /single sign-on/i.test(await lp.locator("form [role=alert]").innerText()), "an editor's password is refused, pointing to SSO");
check(await passwordSignIn(await newPage(), OWNER.email, OWNER.password, "?password=1"), "an owner can still sign in with a password");
await db.query(`UPDATE "OrgSettings" SET "ssoPasswordSignIn"='everyone'`);

/* ---- SCIM -------------------------------------------------------------------------------------------------- */
await admin.goto(`${base}/admin/sso`);
await admin.click("button:has-text('Make a SCIM token')");
const tokenCode = admin.getByRole("status").filter({ hasText: "SCIM token" }).locator("code");
await tokenCode.waitFor({ timeout: 15_000 });
const TOKEN = (await tokenCode.innerText()).trim();
check(TOKEN.startsWith("cfscim_"), "an owner makes a SCIM token (shown once)");
const scim = async (method, path, body) => {
  const r = await fetch(`${base}/scim/v2${path}`, { method, headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/scim+json" }, body: body && JSON.stringify(body) });
  return { status: r.status, body: r.status === 204 ? null : await r.json().catch(() => null), type: r.headers.get("content-type") };
};
check((await fetch(`${base}/scim/v2/Users`)).status === 401 && (await fetch(`${base}/scim/v2/Users`, { headers: { authorization: "Bearer nope" } })).status === 401, "SCIM without the token gets 401");
const spc = await scim("GET", "/ServiceProviderConfig");
check(spc.status === 200 && spc.body.patch.supported && spc.body.filter.supported && spc.type.includes("scim+json"), "ServiceProviderConfig: PATCH and filters supported, application/scim+json");
check((await scim("GET", "/ResourceTypes")).body.totalResults === 2 && (await scim("GET", "/Schemas")).body.Resources.length === 2, "ResourceTypes and Schemas answer");
const USER = "urn:ietf:params:scim:schemas:core:2.0:User";
const grace = { schemas: [USER], userName: `grace@${D}`, externalId: `jc-${stamp}-g`, name: { givenName: "Grace", familyName: "Hopper" }, emails: [{ value: `grace@${D}`, primary: true, type: "work" }], active: true };
const created = await scim("POST", "/Users", grace);
check(created.status === 201 && created.body.id && created.body.userName === grace.userName && created.body.active === true, "POST /Users creates a member (201)");
const gid = created.body.id;
const gRow = (await db.query(`SELECT name, role, "passwordHash", "scimManaged" FROM "User" WHERE id=$1`, [gid])).rows[0];
check(gRow.name === "Grace Hopper" && gRow.role === "VIEWER" && gRow.passwordHash === "" && gRow.scimManaged, "…named, with the default role (viewer, as set above), no password, marked as provisioned");
check((await scim("GET", `/Users?filter=${encodeURIComponent(`userName eq "GRACE@${D}"`)}`)).body.totalResults === 1, "filter userName eq (case-insensitive) finds them");
check((await scim("GET", `/Users?filter=${encodeURIComponent(`externalId eq "jc-${stamp}-g"`)}`)).body.Resources[0]?.id === gid, "filter externalId eq finds them");
check((await scim("GET", `/Users?filter=${encodeURIComponent(`userName eq "nobody@${D}"`)}`)).body.totalResults === 0, "an unknown userName finds nothing");
check((await scim("GET", `/Users?filter=${encodeURIComponent("title co \"x\"")}`)).status === 400, "an unsupported filter is a 400 invalidFilter");
check((await scim("GET", "/Users?startIndex=1&count=1")).body.Resources.length === 1, "paging with startIndex/count");
const adopted = await scim("POST", "/Users", { schemas: [USER], userName: `old@${D}`, externalId: `jc-${stamp}-o`, name: { givenName: "Old", familyName: "Hand" }, active: true });
check(adopted.status === 200 && adopted.body.id === `old-${stamp}`, "POST for an existing member takes the account over instead of failing");
const patched = await scim("PATCH", `/Users/${gid}`, { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations: [{ op: "replace", value: { "name.givenName": "Amazing Grace", "name.familyName": "Hopper" } }, { op: "replace", path: "emails[type eq \"work\"].value", value: `amazing.grace@${D}` }] });
check(patched.status === 200 && patched.body.name.formatted === "Amazing Grace Hopper" && patched.body.userName === `amazing.grace@${D}`, "PATCH renames and changes the email (path-less and filtered paths)");
// Deactivating signs them out.
const gp = await newPage();
await ssoSignIn(gp, { sub: `grace-${stamp}`, email: `amazing.grace@${D}`, name: "Grace" });
check(!gp.url().includes("/login"), "the provisioned member signs in with SSO");
const off = await scim("PATCH", `/Users/${gid}`, { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations: [{ op: "replace", path: "active", value: false }] });
check(off.status === 200 && off.body.active === false, "PATCH active=false deactivates");
await gp.goto(`${base}/`);
check(gp.url().includes("/login"), "…and signs them out at once");
const on = await scim("PUT", `/Users/${gid}`, { schemas: [USER], userName: `amazing.grace@${D}`, name: { givenName: "Amazing Grace", familyName: "Hopper" }, active: true });
check(on.status === 200 && on.body.active === true, "PUT with active=true reactivates");
const conflict = await scim("PATCH", `/Users/${gid}`, { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations: [{ op: "replace", path: "userName", value: ada.email }] });
check(conflict.status === 409 && conflict.body.scimType === "uniqueness", "taking another member's email is a 409");
// Groups set roles.
const GROUP = "urn:ietf:params:scim:schemas:core:2.0:Group";
const grp = await scim("POST", "/Groups", { schemas: [GROUP], displayName: "CF Admins", externalId: `jcg-${stamp}`, members: [{ value: gid }] });
check(grp.status === 201 && grp.body.members.length === 1, "POST /Groups with a member");
check((await role(`amazing.grace@${D}`)).role === "OWNER", "a member of a group mapped to owners becomes an owner");
const rm = await scim("PATCH", `/Groups/${grp.body.id}`, { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations: [{ op: "remove", path: `members[value eq "${gid}"]` }] });
check(rm.status === 200 && rm.body.members.length === 0, "PATCH removes a member by filter");
check((await role(`amazing.grace@${D}`)).role === "OWNER", "leaving every mapped group keeps the role (nothing to map from)");
const eds = await scim("POST", "/Groups", { schemas: [GROUP], displayName: "Course Authors", members: [] });
await scim("PATCH", `/Groups/${eds.body.id}`, { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations: [{ op: "add", path: "members", value: [{ value: gid }] }] });
check((await role(`amazing.grace@${D}`)).role === "EDITOR", "joining a group mapped to editors makes them an editor");
check((await scim("GET", `/Groups?filter=${encodeURIComponent('displayName eq "course authors"')}&excludedAttributes=members`)).body.Resources[0]?.members === undefined, "group filters and excludedAttributes=members work");
check((await scim("POST", "/Groups", { schemas: [GROUP], displayName: "Course Authors" })).status === 409, "a duplicate group name is a 409");
check((await scim("GET", `/Users/${gid}`)).body.groups.some((g) => g.display === "Course Authors"), "a user shows their groups");
// The last owner can't be deactivated.
const owners = (await db.query(`SELECT id FROM "User" WHERE role='OWNER' AND "disabledAt" IS NULL`)).rows.map((r) => r.id);
await db.query(`UPDATE "User" SET role='EDITOR' WHERE role='OWNER' AND email <> $1`, [OWNER.email]);
const ownerId = (await db.query(`SELECT id FROM "User" WHERE email=$1`, [OWNER.email])).rows[0].id;
const last = await scim("PATCH", `/Users/${ownerId}`, { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations: [{ op: "replace", path: "active", value: false }] });
check(last.status === 400 && /last active owner/.test(last.body.detail), "the last active owner can't be deactivated");
await db.query(`UPDATE "User" SET role='OWNER' WHERE id = ANY($1)`, [owners]);
const del = await scim("DELETE", `/Users/${gid}`);
const after = await db.query(`SELECT "disabledAt" FROM "User" WHERE id=$1`, [gid]);
check(del.status === 204 && after.rows[0]?.disabledAt, "DELETE suspends the member (their courses stay)");
check((await scim("GET", `/Users/nope`)).status === 404, "an unknown user is a 404");
await scim("DELETE", `/Groups/${grp.body.id}`);
check((await scim("GET", `/Groups/${grp.body.id}`)).status === 404, "DELETE /Groups removes the group");

/* ---- MCP gateway client ------------------------------------------------------------------------------------- */
const meta = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
check(["client_secret_post", "client_secret_basic", "none"].every((m) => meta.token_endpoint_auth_methods_supported.includes(m)), "OAuth metadata advertises client_secret_post and client_secret_basic");
await admin.goto(`${base}/admin/ai`);
await admin.getByText("Add a gateway client").click();
await admin.fill("#gw-name", "E2E gateway");
await admin.fill("#gw-uris", GW_CALLBACK);
await admin.click("button:has-text('Add client')");
const codesShown = admin.getByRole("status").filter({ hasText: "shown once" }).locator("code");
await codesShown.nth(1).waitFor({ timeout: 15_000 });
const [GW_ID, GW_SECRET] = [(await codesShown.nth(0).innerText()).trim(), (await codesShown.nth(1).innerText()).trim()];
check(GW_SECRET.startsWith("cfsec_") && (await db.query(`SELECT "secretHash" FROM "OAuthClient" WHERE id=$1`, [GW_ID])).rows[0]?.secretHash, "an owner adds a gateway client with a secret (stored hashed)");
await axe(admin, "Admin → AI access with gateways");
// The gateway sends the person to authorize, without PKCE (allowed for a client with a secret).
await p1.goto(`${base}/oauth/authorize?response_type=code&client_id=${GW_ID}&redirect_uri=${encodeURIComponent(GW_CALLBACK)}&state=st-${stamp}&scope=courses`);
check(await p1.getByRole("heading", { name: /E2E gateway wants to access/ }).isVisible(), "the consent screen names the gateway");
await p1.click("button:has-text('Allow')");
await p1.waitForURL((u) => u.port === String(GW_PORT), { timeout: 15_000 });
const gwCode = gwHit?.searchParams.get("code");
check(gwCode && gwHit.searchParams.get("state") === `st-${stamp}`, "approving sends a code back to the gateway's callback");
const tokenReq = (auth, extra = {}) => fetch(`${base}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...(auth.basic && { authorization: `Basic ${Buffer.from(`${GW_ID}:${auth.basic}`).toString("base64")}` }) }, body: new URLSearchParams({ grant_type: "authorization_code", code: gwCode, redirect_uri: GW_CALLBACK, ...(auth.post && { client_id: GW_ID, client_secret: auth.post }), ...(auth.none && { client_id: GW_ID }), ...extra }) });
check((await tokenReq({ none: true })).status === 401, "no secret: invalid_client");
check((await tokenReq({ basic: "wrong" })).status === 401, "a wrong secret: invalid_client");
// Client authentication is checked before the code is looked at, so refused attempts don't use the code up.
const tok = await tokenReq({ basic: GW_SECRET });
const tj = await tok.json();
check(tok.status === 200 && tj.access_token && tj.refresh_token, "client_secret_basic with the right secret gets tokens");
const refreshed = await fetch(`${base}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: tj.refresh_token, client_id: GW_ID, client_secret: GW_SECRET }) });
const rj = await refreshed.json();
check(refreshed.status === 200 && rj.access_token, "refreshing with client_secret_post works");
const mcp = (body) => fetch(`${base}/mcp`, { method: "POST", headers: { authorization: `Bearer ${rj.access_token}`, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" }, body: JSON.stringify(body) });
const init = await (await mcp({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "jumpcloud-ai-gateway", version: "1" } } })).json();
check(init.result?.protocolVersion === "2025-06-18", `MCP accepts protocol 2025-06-18 through the gateway (${init.result?.protocolVersion})`);
const init0326 = await (await mcp({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "gw", version: "1" } } })).json();
check(init0326.result?.protocolVersion === "2025-03-26", "…and 2025-03-26");
const tools = await (await mcp({ jsonrpc: "2.0", id: 3, method: "tools/list" })).json();
check((tools.result?.tools?.length ?? 0) > 5 && tools.result.tools.every((t) => t.name.length <= 40), `tools/list works (${tools.result?.tools?.length} tools, short names for a gateway prefix)`);
await admin.goto(`${base}/admin/ai`);
await admin.getByRole("button", { name: "Remove E2E gateway" }).click();
await admin.getByRole("button", { name: "Remove E2E gateway" }).waitFor({ state: "detached", timeout: 10_000 }).catch(() => {});
check((await db.query(`SELECT count(*)::int n FROM "OAuthClient" WHERE id=$1`, [GW_ID])).rows[0].n === 0 && (await mcp({ jsonrpc: "2.0", id: 4, method: "tools/list" })).status === 401, "removing the gateway client disconnects everyone who used it");

/* ---- tidy up -------------------------------------------------------------------------------------------------- */
await db.query(`UPDATE "OrgSettings" SET "ssoEnabled"=false, "ssoIssuer"=NULL, "ssoClientId"=NULL, "ssoClientSecret"=NULL, "ssoPasswordSignIn"='everyone', "roleGroups"='{}', "scimTokenHash"=NULL, "scimTokenPrefix"=NULL, "ssoButtonLabel"='Sign in with SSO', "ssoDefaultRole"='EDITOR'`);
await db.query(`DELETE FROM "ScimGroup"`);
await db.query(`DELETE FROM "User" WHERE email LIKE '%@${D}'`);
await browser.close();
idp.close(); gw.close();
await db.end();
console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
