import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// Accessibility gate for the authoring UI (not just the learner player):
// zero WCAG 2.2 AA violations on every studio surface.
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function scan(page: Page, label: string, include?: string, exclude?: string) {
  let b = new AxeBuilder({ page }).withTags(TAGS);
  if (include) b = b.include(include);
  if (exclude) b = b.exclude(exclude);
  const r = await b.analyze();
  const summary = r.violations.map((v) => `${label}: ${v.id} (${v.nodes.length}) ${v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")}`);
  expect.soft(summary).toEqual([]);
}

test("studio surfaces have no WCAG 2.2 AA violations", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/login");
  await scan(page, "login");
  await page.fill("#email", "owner@courseforge.local");
  await page.fill("#password", "dev-password-123");
  await page.click("button:has-text('Sign in')");
  await page.waitForURL("/");
  await scan(page, "dashboard");

  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "New course" }).click();
  await page.waitForTimeout(450);
  await scan(page, "new course dialog");
  await page.fill("#title", "A11y check");
  await page.locator("label:has(input[name=template][value=sample])").click();
  await page.click("button:has-text('Create course')");
  await page.waitForURL(/\/courses\//);
  await page.waitForSelector(".ed-block");
  await page.waitForTimeout(800);
  await scan(page, "editor");

  await page.locator(".ed-block").nth(1).click({ position: { x: 40, y: 40 } });
  await page.waitForSelector('aside[aria-label="Block settings"]');
  await scan(page, "inspector:content", 'aside[aria-label="Block settings"]');
  await page.click('aside[aria-label="Block settings"] [role="tab"]:has-text("style")');
  await scan(page, "inspector:style", 'aside[aria-label="Block settings"]');

  // Design panel (cover, navigation, lesson headers), with the custom-colour and image options open.
  await page.getByRole("button", { name: "Design", exact: true }).click();
  const design = page.getByRole("complementary", { name: "Design" });
  await design.getByRole("radiogroup", { name: "Layout" }).getByRole("radio", { name: "Overlay" }).click();
  await design.getByRole("radiogroup", { name: "Over the image" }).getByRole("radio", { name: "Dark" }).click();
  await design.getByRole("radiogroup", { name: "Lesson header background" }).getByRole("radio", { name: "Custom" }).click();
  await scan(page, "design panel", 'aside[aria-label="Design"]');
  await design.getByRole("button", { name: "Close design" }).click();

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("/");
  await page.waitForSelector('[aria-label="Insert block"]');
  await page.waitForTimeout(300);
  await scan(page, "block picker", '[aria-label="Insert block"]');
  await page.keyboard.press("Escape");

  await page.locator('nav[aria-label="Lessons"] li').first().hover();
  await page.locator('nav[aria-label="Lessons"] button[aria-haspopup="menu"]').first().click();
  await page.waitForTimeout(300);
  // The open menu necessarily covers the row beneath it; scan the menu itself.
  await scan(page, "lesson menu", '[role="menu"]');
  await page.keyboard.press("Escape");

  await page.click('button:has-text("Preview")');
  await page.frameLocator('iframe[title="Learner preview"]').locator("h1").first().waitFor();
  // The player inside the iframe has its own axe gate (apps/player/tests/a11y.spec.ts).
  await scan(page, "preview chrome", '[aria-label="Learner preview"]', "iframe");
  await page.keyboard.press("Escape");

  const img = page.locator('.ed-block:has([data-cf-block="image"][data-variant="image-text"])');
  await img.click({ position: { x: 30, y: 30 } });
  await page.click('aside[aria-label="Block settings"] button:has-text("Free images")');
  await page.fill('[aria-label="Search images"]', "lake");
  await page.waitForSelector('[aria-label="Search free images"] ul li', { timeout: 20000 });
  await scan(page, "stock picker", '[aria-label="Search free images"]');
});

test("settings pages and an editor with every block type have no violations", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/login");
  await page.fill("#email", "owner@courseforge.local");
  await page.fill("#password", "dev-password-123");
  await page.click("button:has-text('Sign in')");
  await page.waitForURL("/");
  await page.goto("/settings/members");
  await scan(page, "members");
  await page.goto("/settings/account");
  await scan(page, "account");
  await page.goto("/settings/connections");
  await scan(page, "connections");
  // OAuth consent screen (as Claude.ai would open it).
  const reg = await (await page.request.post("/oauth/register", { data: { client_name: "Claude", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] } })).json();
  await page.goto(`/oauth/authorize?response_type=code&client_id=${reg.client_id}&redirect_uri=${encodeURIComponent("https://claude.ai/api/mcp/auth_callback")}&code_challenge=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG&code_challenge_method=S256&state=s`);
  await scan(page, "oauth consent");

  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "New course" }).click();
  await page.fill("#title", "Every block");
  await page.click("button:has-text('Create course')");
  await page.waitForURL(/\/courses\//);
  await page.waitForSelector(".ed-block");
  const types = ["Text", "Statement", "Note", "Quote", "List", "Image", "Gallery", "Stats", "Video", "Accordion", "Tabs", "Flashcards", "Process", "Button", "Knowledge check", "Divider", "Table", "Audio", "Embed", "Attachment", "Code snippet", "Labeled graphic", "Sorting activity", "Scenario", "Chart", "Code block", "Math", "Continue"];
  for (const [i, t] of types.entries()) {
    await page.click(".ed-inserter--always button");
    await page.getByRole("textbox", { name: "Search blocks" }).last().fill(t); // the picker just opened (a closing one can linger)
    // Click the block named exactly this: the first match isn't always it (Cards' description mentions "process"), and
    // clicking doesn't depend on a key press landing after the search has narrowed (it can arrive early on a busy machine).
    const name = new RegExp(`^${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
    await page.getByRole("listbox", { name: "Blocks" }).last().getByRole("option", { name }).first().click();
    await expect(page.locator(".ed-block")).toHaveCount(i + 2); // some blocks load their code lazily
  }
  await expect(page.locator(".ed-block")).toHaveCount(types.length + 1);
  // The canvas scrolls inside its own panel: scroll it to the end so every block has entered.
  await page.evaluate(() => {
    const m = document.querySelector('main[aria-label="Lesson canvas"]')!;
    m.scrollTop = m.scrollHeight;
  });
  await page.waitForTimeout(1200);
  const hidden = await page.locator(".cf-block__inner").evaluateAll((els) => els.filter((e) => getComputedStyle(e).opacity !== "1").length);
  expect(hidden).toBe(0);
  await scan(page, "editor with every block");
});

test("brand kit pages have no violations", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/login");
  await page.fill("#email", "owner@courseforge.local");
  await page.fill("#password", "dev-password-123");
  await page.click("button:has-text('Sign in')");
  await page.waitForURL("/");
  // A kit from a pasted brand document (no network needed).
  const r = await page.request.post("/api/brand/import", { data: { text: "# Axe Co brand\n\n## Colours\n\n- Primary: #0f766e\n- Accent: #f59e0b\n\n## Typography\n\n- Headings: Manrope\n- Body: Inter\n", filename: "SKILL.md" } });
  const { id } = await r.json();
  await page.goto("/brand");
  await scan(page, "brand kits");
  await page.click("text=New brand kit");
  await page.waitForSelector('[role="dialog"]');
  await page.waitForTimeout(300);
  await scan(page, "import dialog", '[role="dialog"]');
  await page.keyboard.press("Escape");
  await page.goto(`/brand/${id}`);
  await page.frameLocator('iframe[title="Brand preview"]').locator("h1").first().waitFor();
  // The player inside the iframe has its own axe gate.
  await scan(page, "kit editor", undefined, "iframe");
  await page.getByRole("button", { name: "Change font" }).first().click();
  await page.waitForTimeout(500);
  await scan(page, "font picker", undefined, "iframe");
});

test("question library pages have no violations", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/login");
  await page.fill("#email", "owner@courseforge.local");
  await page.fill("#password", "dev-password-123");
  await page.click("button:has-text('Sign in')");
  await page.waitForURL("/");
  // A library bank, its editor and the list.
  await page.goto("/banks");
  await page.waitForLoadState("networkidle");
  await page.click("button:has-text('New bank')");
  await page.waitForURL(/\/banks\/.+/);
  await page.getByRole("textbox", { name: "Bank title" }).fill("Axe bank");
  await page.getByRole("button", { name: "Single choice" }).last().click();
  await page.waitForLoadState("networkidle");
  await scan(page, "library bank editor");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForLoadState("networkidle");
  await page.goto("/banks");
  await scan(page, "library list");
  // Clean up.
  page.once("dialog", (d) => d.accept());
  await page.getByRole("link", { name: /Axe bank/ }).click();
  await page.getByRole("button", { name: "Delete from library" }).click();
  await page.waitForURL("/banks");
});

test("LMS export dialog has no violations", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/login");
  await page.fill("#email", "owner@courseforge.local");
  await page.fill("#password", "dev-password-123");
  await page.click("button:has-text('Sign in')");
  await page.waitForURL("/");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "New course" }).click();
  await page.fill("#title", "LMS dialog check");
  await page.click("button:has-text('Create course')");
  await page.waitForURL(/\/courses\//);
  await page.waitForSelector(".ed-block");
  await page.click("button:has-text('Export')");
  await page.click("text=LMS package…");
  await page.waitForSelector('[aria-labelledby="lms-title"]');
  await page.waitForTimeout(300);
  await scan(page, "lms dialog", '[aria-labelledby="lms-title"]');
  await page.screenshot({ path: test.info().outputPath("lms-dialog.png") });
});
