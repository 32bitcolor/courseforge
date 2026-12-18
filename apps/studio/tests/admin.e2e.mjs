// Administration and account controls, end to end, with axe on every page.
// An owner adds a member, who must choose a password; suspends, reactivates,
// resets and signs them out; transfers a course; changes policies; turns AI off;
// reads and exports the audit log. The member manages profile, browsers and
// preferences. Needs studio :3100 + collab :3200. Usage: node tests/admin.e2e.mjs [outDir]
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "@playwright/test";
const base = process.env.STUDIO_URL ?? "http://localhost:3100";
const out = process.argv[2] ?? ".";
const check = (ok, msg) => { console.log(`${ok ? "✓" : "✗"} ${msg}`); if (!ok) process.exitCode = 1; };
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const axe = async (page, label) => {
  const r = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  check(r.violations.length === 0, `axe: ${label}${r.violations.length ? ` → ${r.violations.map((v) => `${v.id} (${v.nodes[0]?.target})`).join("; ")}` : ""}`);
};
const b = await chromium.launch();
const ctx = async () => b.newContext({ viewport: { width: 1360, height: 950 } });
const signIn = async (page, email, password) => {
  await page.goto(base + "/login");
  await page.fill("#email", email);
  await page.fill("#password", password);
  await page.click("button:has-text('Sign in')");
  // Wait for the outcome (leaving the sign-in page, or an error), so attempts don't abort each other.
  await Promise.race([page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 8000 }), page.locator('[role="alert"]').waitFor({ timeout: 8000 })]).catch(() => {});
};
const stamp = Date.now().toString(36);
const email = `ada-${stamp}@example.com`;
const NAME = `Ada King ${stamp}`;

const owner = await (await ctx()).newPage();
await signIn(owner, "owner@courseforge.local", "dev-password-123");
await owner.waitForURL(base + "/");

// Overview and every admin page are accessible.
for (const [path, label] of [["/admin", "admin overview"], ["/admin/members", "members"], ["/admin/courses", "courses"], ["/admin/ai", "AI access"], ["/admin/sso", "single sign-on"], ["/admin/audit", "audit log"], ["/admin/settings", "settings"]]) {
  await owner.goto(base + path);
  await owner.locator("h1").waitFor();
  await axe(owner, label);
}
await owner.goto(base + "/admin");
await owner.screenshot({ path: `${out}/admin-overview.png`, fullPage: true });

// Add a member: one-time password; they must choose their own.
await owner.goto(base + "/admin/members");
await owner.fill("#m-name", "Ada Lovelace");
await owner.fill("#m-email", email);
await owner.getByRole("button", { name: "Add", exact: true }).click();
const temp = (await owner.locator('[role="status"] code').first().textContent()).trim();
check(temp.length > 10, "add member: a one-time password is shown once");
const memberCtx = await ctx();
const member = await memberCtx.newPage();
await signIn(member, email, temp);
await member.waitForURL(/\/settings\/account\?tab=security&required=1/);
await member.goto(base + "/");
check(/settings\/account/.test(member.url()), "with a one-time password, every page sends the member to choose a new one");
await member.fill("#current", temp);
await member.fill("#next", "a-much-better-password-1");
await member.click("button:has-text('Change password')");
await member.getByText("Password changed").waitFor();
await member.goto(base + "/");
check(member.url() === base + "/", "after choosing a password the member can use CourseForge");
await axe(member, "account: password and sign-in");

// Member account: profile, preferences, data.
await member.goto(base + "/settings/account?tab=profile");
await axe(member, "account: profile");
await member.fill("#p-name", NAME);
await member.click("button:has-text('Save profile')");
await member.getByText("Profile saved").waitFor();
check((await member.locator("aside").first().textContent()).includes(NAME), "profile: the new name shows in the sidebar");
await member.goto(base + "/settings/account?tab=preferences");
await axe(member, "account: preferences");
await member.getByLabel("Open block settings when I select a block").uncheck();
await member.click("button:has-text('Save preferences')");
await member.getByText("Saved.").waitFor();
await member.goto(base + "/settings/account?tab=data");
await axe(member, "account: your data");
const dl = await member.request.get(base + "/api/account/export");
const data = await dl.json();
check(data.profile.email === email && Array.isArray(data.sessions) && !JSON.stringify(data).includes("tokenHash"), "download my data: profile and sessions, no secrets");

// A second browser for the member; they sign it out from the first.
const second = await (await ctx()).newPage();
await signIn(second, email, "a-much-better-password-1");
await second.waitForURL(base + "/");
await member.goto(base + "/settings/account?tab=security");
check((await member.locator("text=This browser").count()) === 1 && (await member.getByRole("button", { name: /^Sign out .+/ }).count()) >= 1, "signed-in browsers lists both, marking this one");
await member.click("button:has-text('Sign out everywhere else')");
await member.getByRole("button", { name: "Sign out everywhere else" }).waitFor({ state: "detached" });
await second.goto(base + "/settings/account");
check(/\/login/.test(second.url()), "“Sign out everywhere else” ends the other browser's session");

// Owner suspends: the member is signed out and can't sign in; reactivate restores access.
/** A member's actions menu. The table can re-render as a page refresh lands (after an action, or just after loading): open the menu again if it's replaced mid-click. */
const memberAction = async (item) => {
  for (let i = 0; ; i++) {
    await owner.getByRole("button", { name: `Actions for ${NAME}` }).click();
    if (await owner.getByRole("menuitem", { name: item }).click({ timeout: 4000 }).then(() => true, (e) => { if (i >= 2) throw e; return false; })) return;
    await owner.keyboard.press("Escape");
  }
};
await owner.goto(base + "/admin/members");
await memberAction("Suspend");
await owner.locator("tr", { hasText: email }).getByText("Suspended", { exact: true }).filter({ visible: true }).first().waitFor();
await member.goto(base + "/");
check(/\/login/.test(member.url()), `suspending signs the member out at once (${member.url()})`);
await signIn(member, email, "a-much-better-password-1");
const seen = (page, text) => page.getByText(text).waitFor({ timeout: 6000 }).then(() => true, () => false);
check(await seen(member, "This account is suspended"), "a suspended member can't sign in (and is told why)");
await memberAction("Reactivate");
await owner.waitForTimeout(800);
await signIn(member, email, "a-much-better-password-1");
await member.waitForURL(base + "/");
check(true, "reactivated member signs in again");

// Owner resets the password: one-time password, sessions end.
await owner.goto(base + "/admin/members");
await memberAction("Reset password");
await owner.click("button:has-text('Reset password')");
const temp2 = (await owner.locator('[role="status"] code').first().textContent()).trim();
await member.goto(base + "/");
check(temp2 !== temp && /\/login/.test(member.url()), "reset password: a new one-time password, and the member is signed out");
await owner.screenshot({ path: `${out}/admin-members.png`, fullPage: true });

// Lockout policy: 3 failed attempts lock the email even with the right password.
await owner.goto(base + "/admin/settings");
await owner.fill("#f-lockoutAttempts", "3");
await owner.locator("form", { has: owner.locator("#f-lockoutAttempts") }).getByRole("button", { name: "Save" }).click();
await owner.locator("form", { has: owner.locator("#f-lockoutAttempts") }).getByText("Saved").waitFor();
for (let i = 0; i < 3; i++) await signIn(member, email, "wrong-password");
await signIn(member, email, temp2);
check(await seen(member, "Too many attempts"), "lockout: after 3 failures even the right password is refused for 15 minutes");
await owner.fill("#f-lockoutAttempts", "10");
await owner.locator("form", { has: owner.locator("#f-lockoutAttempts") }).getByRole("button", { name: "Save" }).click();

// Organisation name shows in the sidebar.
await owner.fill("#o-name", "Planet Express Academy");
await owner.locator("form", { has: owner.locator("#o-name") }).getByRole("button", { name: "Save" }).click();
await owner.locator("form", { has: owner.locator("#o-name") }).getByText("Saved").waitFor();
await owner.goto(base + "/");
check((await owner.locator("aside").first().textContent()).includes("Planet Express Academy"), "organisation name appears in the sidebar");
await owner.goto(base + "/admin/settings");
await owner.fill("#o-name", "CourseForge");
await owner.locator("form", { has: owner.locator("#o-name") }).getByRole("button", { name: "Save" }).click();
await owner.locator("form", { has: owner.locator("#o-name") }).getByText("Saved").waitFor();

// AI access off: tokens stop working; back on: they work again.
await owner.goto(base + "/settings/connections");
await owner.fill("#t-name", "Admin e2e");
await owner.click("button:has-text('Create token')");
const token = await owner.locator('[role="status"] code').first().textContent();
const mcp = (t) => owner.request.post(base + "/mcp", { headers: { Authorization: `Bearer ${t}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, data: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} } });
check((await mcp(token)).status() === 200, "AI token works while AI access is on");
await owner.goto(base + "/admin/ai");
check((await owner.getByText("Admin e2e").count()) > 0, "AI access lists the new token");
await owner.goto(base + "/admin/settings");
await owner.getByLabel("Allow AI assistants").uncheck();
await owner.locator("form", { has: owner.getByLabel("Allow AI assistants") }).getByRole("button", { name: "Save" }).click();
await owner.locator("form", { has: owner.getByLabel("Allow AI assistants") }).getByText("Saved").waitFor();
check((await mcp(token)).status() === 401, "turning AI access off stops tokens immediately");
await owner.getByLabel("Allow AI assistants").check();
await owner.locator("form", { has: owner.getByLabel("Allow AI assistants") }).getByRole("button", { name: "Save" }).click();
await owner.waitForTimeout(500);
check((await mcp(token)).status() === 200, "turning it back on restores them");
await owner.goto(base + "/admin/ai");
await owner.getByRole("button", { name: /Revoke Admin e2e/ }).click();
await owner.getByRole("button", { name: /Revoke Admin e2e/ }).waitFor({ state: "detached", timeout: 15_000 });
check((await mcp(token)).status() === 401, "owner revokes a token from AI access");

// Courses: transfer a new course to the member, then remove the member (work moves back).
await owner.goto(base + "/admin/courses");
const firstCourse = owner.locator("tbody tr").first();
const title = (await firstCourse.locator("td").first().textContent()).trim();
await firstCourse.getByRole("button", { name: /^Transfer / }).click();
await owner.locator('select[name="to"]').selectOption({ label: `${NAME} (${email})` });
await owner.click("button:has-text('Transfer')");
await owner.waitForTimeout(800);
await owner.goto(base + `/admin/courses?q=${encodeURIComponent(title)}`);
check((await owner.locator("tbody tr").first().textContent()).includes(NAME), `transfer: “${title}” now belongs to Ada`);

await owner.goto(base + "/admin/members");
await memberAction("Remove…");
await owner.getByLabel("Type their email to confirm").fill(email);
await owner.click("button:has-text('Remove member')");
await owner.waitForTimeout(900);
check((await owner.getByText(email).count()) === 0, "remove member (after typing their email)");
await owner.goto(base + `/admin/courses?q=${encodeURIComponent(title)}`);
check(!(await owner.locator("tbody tr").first().textContent()).includes(NAME), "their course moved back to the owner");

// Audit log: the story above, filterable and exportable.
await owner.goto(base + "/admin/audit?q=" + encodeURIComponent(email));
const log = await owner.locator("tbody").textContent();
for (const what of ["Added a member", "Suspended a member", "Reactivated a member", "Reset a password", "Failed sign-in", "Removed a member"]) check(log.includes(what), `audit log records “${what}”`);
await owner.screenshot({ path: `${out}/admin-audit.png`, fullPage: true });
const csv = await (await owner.request.get(base + "/api/admin/audit?q=" + encodeURIComponent(email))).text();
check(csv.startsWith('"time_utc","actor","action"') && csv.includes("member.removed"), "audit CSV export with the same filter");
const forbidden = await second.request.get(base + "/api/admin/audit");
check(forbidden.status() === 403 || forbidden.status() === 401, "non-owners can't export the audit log");

await b.close();
