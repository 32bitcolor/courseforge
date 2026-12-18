// Screenshots for the help centre (docs/help → /help/*.png in apps/studio/public/help).
// Builds what it photographs (a sample course, a quiz, a scenario, a glossary, a canvas,
// narration, a translation, live packages, an import), then deletes it. Every image the
// help articles use comes from here. Needs studio :3100 + collab :3200 + renderer.
// Usage: node tests/help-screens.mjs
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { makePptx } from "../../../packages/import/src/fixtures/build.ts";

const base = process.env.STUDIO_URL ?? "http://localhost:3100";
const out = new URL("../public/help/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
// Hide Next.js's development badge ("1 Insight") from the screenshots.
await ctx.addInitScript(() => {
  const hide = () => document.head && !document.getElementById("hide-next-dev") && document.head.insertAdjacentHTML("beforeend", '<style id="hide-next-dev">nextjs-portal{display:none!important}</style>');
  document.addEventListener("DOMContentLoaded", hide);
  hide();
});
const page = await ctx.newPage();
const shot = async (name, opts = {}) => {
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}${name}.png`, ...opts });
  console.log("✓", name);
};
/** A screenshot of one element, with some breathing room. */
const shotOf = async (name, locator, pad = 24) => {
  await page.waitForTimeout(500);
  const r = await locator.boundingBox();
  await page.screenshot({ path: `${out}${name}.png`, clip: { x: Math.max(0, r.x - pad), y: Math.max(0, r.y - pad), width: r.width + pad * 2, height: r.height + pad * 2 } });
  console.log("✓", name);
};
await page.emulateMedia({ reducedMotion: "reduce" });
await page.goto(base + "/login");
await page.fill("#email", "owner@courseforge.local");
await page.fill("#password", "dev-password-123");
await page.click("button:has-text('Sign in')");
await page.waitForURL(base + "/");
await page.goto(base + "/settings/connections");
await page.fill("#t-name", "Help screenshots");
await page.click("button:has-text('Create token')");
const token = await page.locator('[role="status"] code').first().textContent();
const mcp = new Client({ name: "help-screens", version: "1.0.0" });
await mcp.connect(new StreamableHTTPClientTransport(new URL(base + "/mcp"), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
const call = async (name, args = {}) => {
  const r = await mcp.callTool({ name, arguments: args });
  const text = r.content.find((c) => c.type === "text")?.text ?? "";
  if (r.isError) throw new Error(`${name}: ${text}`);
  try { return JSON.parse(text.slice(text.search(/[[{]/))); } catch { return text; }
};

// A fictional, neutral brand for every screenshot (never a real organisation's kit, whatever the
// database holds). Created once, then reused.
const KIT = "Fernwood Learning";
const kits = await call("list_brand_kits");
let kitId = (kits.kits ?? kits).find?.((k) => k.name === KIT)?.id;
if (!kitId) {
  const made = await call("create_brand_kit", {
    name: KIT,
    description: "Fernwood's learning team: calm, practical training for a growing company.",
    colors: { primary: "#1f4e5f", accent: "#c8643b", neutral: "#2b2f36" },
    heading_font: "Fraunces",
    body_font: "Inter",
    shape: "soft",
    motion: "calm",
    voice: "Warm, plain and practical. Speak to the learner as a capable colleague.",
    do: ["Lead with why it matters", "Use short sentences and real examples"],
    dont: ["Jargon without a glossary entry", "Exclamation marks"],
    imagery: "Natural light, real workplaces, people mid-task rather than posing.",
  });
  kitId = made.id ?? made.kit?.id;
}
const brand = (course_id) => call("apply_brand_kit", { course_id, kit_id: kitId });

// Remove what an interrupted earlier run left behind (only this script's own titles).
const TITLES = ["The Art of Giving Feedback", "Information security basics", "Welcome to the team", "Handling customer calls"];
const listed = await call("list_courses");
for (const c of (listed.courses ?? listed)) if (TITLES.includes(c.title) || /^The Art of Giving Feedback \(/.test(c.title)) await call("delete_course", { course_id: c.id, confirm_title: c.title });

// The sample course, via the real "new course" form.
await page.goto(base + "/");
await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "New course" }).click();
  await page.fill("#title", "The Art of Giving Feedback");
await page.locator("label:has(input[name=template][value=sample])").click();
await page.click("button:has-text('Create course')");
await page.waitForURL(/\/courses\//);
const courseId = page.url().split("/courses/")[1];
await brand(courseId);
const img = { src: "/golden/valley.jpg", alt: "Mountains above a lake at dusk" };
await call("update_course", {
  course_id: courseId,
  glossary: [
    { id: "sbi", term: "SBI", definition: "<p>Situation, Behaviour, Impact: a way to structure feedback.</p>" },
    { id: "ff", term: "Feedforward", definition: "<p>Suggestions for the future rather than judgements of the past.</p>" },
  ],
  footnotes: [{ id: "ccl", text: "<p>Center for Creative Leadership.</p>" }],
});
const full = await call("get_course", { course_id: courseId, detail: "full" });
const lesson1 = full.lessons[0].id;
await call("add_lesson", { course_id: courseId, lesson: { title: "Practice conversation", blocks: [] } });
const withScenario = await call("get_course", { course_id: courseId, detail: "full" });
const practice = withScenario.lessons.at(-1).id;
await call("add_blocks", {
  course_id: courseId,
  lesson_id: practice,
  blocks: [
    {
      type: "scenario",
      content: {
        title: "Feedback to Maya",
        variables: [{ id: "trust", name: "Trust", initial: 1, show: true }],
        characters: [{ id: "maya", name: "Maya", role: "Designer", images: { neutral: { src: "/golden/portrait.jpg", alt: "Maya" } } }],
        scenes: [
          { id: "s1", label: "Opening", characterId: "maya", text: "<p>You wanted to talk about the launch?</p>", choices: [{ id: "c1", text: "Can I share what I noticed?", next: "d1", effects: [{ id: "e1", variableId: "trust", value: 2 }] }, { id: "c2", text: "The launch was a mess.", next: "d1", feedback: "<p>That's a judgement, not a behaviour.</p>" }] },
          { id: "d1", label: "Trust check", text: "", routes: [{ id: "r1", variableId: "trust", op: "gte", value: 3, next: "good" }], next: "bad" },
          { id: "good", label: "Good end", characterId: "maya", emotion: "happy", text: "<p>Thanks, that's useful.</p>", ending: "good" },
          { id: "bad", label: "Bad end", characterId: "maya", emotion: "upset", text: "<p>I'd rather not talk about it.</p>", ending: "bad" },
        ],
      },
    },
  ],
});
await call("add_lesson", { course_id: courseId, lesson: { title: "Check your knowledge", type: "quiz", quiz: { passingScore: 80, questions: [
  { kind: "single", question: "<p>Which describes a behaviour?</p>", choices: [{ text: "<p>You interrupted twice</p>", correct: true }, { text: "<p>You were rude</p>" }], feedback: { correct: "<p>Yes: observable.</p>" } },
  { kind: "hotspot", question: "<p>Click the lake.</p>", image: img, regions: [{ label: "The lake", x: 0.1, y: 0.6, w: 0.8, h: 0.3, correct: true }, { label: "The peaks", x: 0.3, y: 0.1, w: 0.4, h: 0.3 }] },
  { kind: "likert", question: "<p>I feel ready to give feedback.</p>", scale: { points: 5, low: "Not at all", high: "Completely" } },
] } } });

// A narrated block and a canvas layout (built-in template) in the first lesson.
const wav = (seconds = 2, rate = 8000) => {
  const n = seconds * rate, b = Buffer.alloc(44 + n);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write("data", 36); b.writeUInt32LE(n, 40); b.fill(128, 44);
  return b;
};
const audio = await (await page.request.post(`${base}/api/assets?name=why-feedback.wav`, { data: wav(), headers: { "content-type": "audio/wav" } })).json();
const narrated = await call("add_blocks", {
  course_id: courseId,
  lesson_id: lesson1,
  position: 0,
  blocks: [{ type: "text", variant: "heading-paragraph", narration: { src: audio.src, position: "top", transcript: "<p>Feedback works when it describes what happened and why it mattered, not who someone is. In this lesson you'll practise a simple structure for it.</p>" }, content: { heading: "Why feedback matters", body: "<p>Feedback works when it describes what happened and why it mattered, not who someone is.</p>" } }],
});
const narratedId = (narrated.block_ids ?? narrated.blocks?.map((x) => x.id) ?? [])[0];
const canvasLesson = (await call("add_lesson", { course_id: courseId, lesson: { title: "How the process works", blocks: [] }, template_id: "builtin:canvas-steps" })).lesson_id;

// Two more courses so the courses page looks like a real workspace (newest first, so they lead the page).
const extra = [];
for (const [title, cover] of [["Information security basics", "/golden/laptop.jpg"], ["Welcome to the team", "/golden/cafe.jpg"]]) {
  const c = await call("create_course", { title, lessons: [{ title: "Introduction", blocks: [{ type: "text", content: { body: "<p>Welcome.</p>" } }] }] });
  await call("update_course", { course_id: c.id, cover: { image: { src: cover, alt: "" } } });
  extra.push([c.id, title]);
}

// Courses page (collab saves the course list a moment after edits; crop to the first row).
await page.waitForTimeout(4000);
await page.goto(base + "/");
await shot("dashboard", { clip: { x: 0, y: 0, width: 1440, height: 515 } });

// Library with folders: a team folder and a private folder on My courses, one course starred.
const folders = [];
const newFolder = async (tab, label, name) => {
  await page.goto(`${base}/?tab=${tab}`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: label }).click();
  await page.getByLabel("Folder name").fill(name);
  await page.getByRole("button", { name: "Create folder" }).click();
  await page.waitForURL(/folder=/);
  folders.push(new URL(page.url()).searchParams.get("folder"));
};
await newFolder("mine", "New folder", "Drafts");
await newFolder("mine", "New folder", "Onboarding refresh");
await newFolder("team", "New team folder", "Customer training");
await page.goto(`${base}/?tab=mine`);
await page.waitForLoadState("networkidle");
await page.getByRole("button", { name: /^Add .* to shortcuts$/ }).first().click();
await page.waitForTimeout(800);
await page.goto(`${base}/?tab=mine`);
await page.waitForLoadState("networkidle");
await shot("library-folders", { clip: { x: 0, y: 0, width: 1440, height: 640 } });
for (const id of folders.reverse()) {
  await page.goto(`${base}/?folder=${id}`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("button", { name: "Delete folder" }).click();
  await page.waitForURL((u) => !u.search.includes(id));
}

// Editor, with a block selected (settings panel open).
await page.goto(`${base}/courses/${courseId}`);
await page.locator(".ed-block").nth(1).click();
await shot("editor");
await shot("inspector", { clip: { x: 1060, y: 56, width: 380, height: 760 } });

// Block picker.
await page.keyboard.press("Escape");
await page.getByRole("button", { name: "Add block" }).click();
await page.waitForTimeout(300);
const picker = await page.getByRole("dialog", { name: "Insert block" }).boundingBox();
await shot("block-picker", { clip: { x: picker.x - 20, y: picker.y - 20, width: picker.width + 40, height: picker.height + 40 } });
await page.keyboard.press("Escape");

// Check panel.
await page.getByRole("button", { name: "Check", exact: true }).click();
await shot("check-panel", { clip: { x: 700, y: 0, width: 740, height: 900 } });
await page.getByRole("button", { name: "Check", exact: true }).click();

// Quiz editor.
await page.getByRole("navigation", { name: "Lessons" }).getByText("Check your knowledge").click();
await page.waitForTimeout(400);
await page.getByText("Click the lake.").first().click();
await shot("quiz-editor");

// Scenario map.
await page.getByRole("navigation", { name: "Lessons" }).getByText("Practice conversation").click();
await page.locator(".cf-scenario__stage").first().click();
await page.getByRole("button", { name: "Open scenario map" }).click();
await page.waitForTimeout(800);
await page.locator('.react-flow__node[data-id="s1"]').click();
await shot("scenario-map");
await page.keyboard.press("Escape");
await page.waitForTimeout(300);

// Canvas editor (a built-in layout with shapes and arrows).
if (canvasLesson) {
  await page.getByRole("navigation", { name: "Lessons" }).getByText("How the process works").click();
  await page.locator(".cf-cv__stage").first().click();
  await page.getByRole("button", { name: "Open canvas editor" }).click();
  await page.getByRole("dialog", { name: "Canvas editor" }).waitFor();
  await page.waitForTimeout(800);
  await shot("canvas-editor");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
}

// Narration on a block, with the transcript open.
await page.goto(`${base}/courses/${courseId}`);
await page.getByRole("navigation", { name: "Lessons" }).getByText(full.lessons[0].title, { exact: true }).first().click();
await page.waitForTimeout(600);
const narr = page.locator(".ed-block", { has: page.locator(".cf-narration") }).first();
await narr.waitFor({ timeout: 15000 });
await narr.click({ position: { x: 20, y: 120 } });
await narr.locator(".cf-narration__btn[aria-expanded]").click();
await narr.locator(".cf-narration__transcript:not([hidden])").waitFor({ timeout: 5000 });
await page.mouse.move(0, 0);
await shotOf("narration", narr.locator(".cf-section, section").first().or(narr).first(), 12);

// Glossary and notes.
await page.getByRole("button", { name: /Glossary and notes/ }).click();
await shotOf("glossary", page.getByRole("region", { name: "Glossary and footnotes" }));

// Share and export dialogs.
await page.getByRole("button", { name: /Share/ }).click();
await page.waitForTimeout(400);
await shotOf("review-dialog", page.getByRole("dialog").first());
await page.keyboard.press("Escape");
await page.goto(`${base}/courses/${courseId}`);
await page.getByRole("button", { name: /Export/ }).click();
await page.getByRole("menuitem", { name: /LMS package/ }).click();
await page.waitForTimeout(400);
await shotOf("lms-dialog", page.getByRole("dialog").first());
await page.keyboard.press("Escape");

// Live packages: two of them, one with update notices on.
const lp1 = await call("create_live_package", { course_id: courseId, standard: "scorm12", title: "Feedback basics (LearnUpon)" });
await call("create_live_package", { course_id: courseId, standard: "cmi5", title: "Feedback basics (Moodle)" });
await call("set_live_package_options", { course_id: courseId, package_id: lp1.id, notify_updates: true });
await page.goto(`${base}/courses/${courseId}`);
await page.getByRole("button", { name: /Export/ }).click();
await page.getByRole("menuitem", { name: /LMS package/ }).click();
const lmsDlg = page.getByRole("dialog").first();
await lmsDlg.locator("label", { hasText: "Live package" }).click();
await page.waitForTimeout(800);
await lmsDlg.getByText("Live packages for this course").scrollIntoViewIfNeeded();
await lmsDlg.evaluate((d) => d.scrollTo(0, d.scrollHeight));
await page.waitForTimeout(400);
await shotOf("live-packages", lmsDlg);
await page.keyboard.press("Escape");

// LMS links (LTI): a fictional Moodle connected by hand, the course offered, the admin page and the dialog (help: lti).
await page.goto(base + "/admin/lti");
await page.getByText("Connect by hand").click();
const LMS = "https://moodle.fernwood.example";
for (const [id, v] of [["name", "Fernwood Moodle"], ["issuer", LMS], ["clientId", "fw7Qk2LmRx9cT4b"], ["authLoginUrl", `${LMS}/mod/lti/auth.php`], ["authTokenUrl", `${LMS}/mod/lti/token.php`], ["jwksUrl", `${LMS}/mod/lti/certs.php`]])
  await page.fill(`#lti-${id}`, v);
await page.getByRole("button", { name: "Connect", exact: true }).click();
await page.getByText("Fernwood Moodle is connected.").waitFor();
await page.goto(base + "/admin/lti");
await page.getByRole("button", { name: "Make a registration link" }).click();
await page.locator('[role="status"] code').first().waitFor();
await shot("admin-lti", { fullPage: true });
await call("offer_course_to_lms", { course_id: courseId });
await page.goto(`${base}/courses/${courseId}`);
await page.getByRole("button", { name: /Export/ }).click();
await page.getByRole("menuitem", { name: /LMS link \(LTI\)/ }).click();
await page.getByRole("dialog", { name: /LMS link/ }).getByText(/Version 1/).waitFor();
await shotOf("lti-dialog", page.getByRole("dialog", { name: /LMS link/ }));
await page.keyboard.press("Escape");
await page.goto(base + "/admin/lti");
await page.getByRole("button", { name: "Disconnect Fernwood Moodle" }).click();
await page.waitForTimeout(800);

// Language and translations, with a French translation.
const units = await call("get_translation_units", { course_id: courseId, target_language: "fr", include_labels: false });
const FR = { "The Art of Giving Feedback": "L'art de donner du feedback", "Why feedback matters": "Pourquoi le feedback compte" };
const texts = Object.fromEntries(units.units.slice(0, 40).map((u) => [u.id, FR[u.text] ?? u.text]));
const tr = await call("apply_translation", { course_id: courseId, target_language: "fr", texts });
const translationId = tr.courseId ?? tr.course_id;
await page.goto(`${base}/courses/${courseId}`);
await page.getByRole("button", { name: /Export/ }).click();
await page.getByRole("menuitem", { name: /Language and translations/ }).click();
await page.waitForTimeout(800);
await shotOf("translations", page.getByRole("dialog").first());
await page.keyboard.press("Escape");

// Import: a PowerPoint deck with a hidden slide.
await page.goto(base + "/");
await page.waitForLoadState("networkidle");
await page.getByRole("button", { name: "Import", exact: true }).click();
const imp = page.getByRole("dialog", { name: "Import a course" });
await imp.waitFor();
await imp.locator("#import-file").setInputFiles({
  name: "customer-calls.pptx",
  mimeType: "application/octet-stream",
  buffer: Buffer.from(
    makePptx([
      { layout: "title", title: "Handling customer calls", subtitle: "Listen first, then help" },
      { title: "Opening the call", bullets: ["Greet the customer by name", "Listen before you answer"] },
      { title: "Finding their account", image: { alt: "The account search screen" } },
      { title: "Closing the call", bullets: ["Summarise what happens next", "Thank them"] },
      { title: "Draft notes", text: "Not ready", hidden: true },
    ]),
  ),
});
await imp.getByRole("button", { name: "Import", exact: true }).click();
await imp.getByRole("status").or(imp.getByRole("alert")).first().waitFor({ timeout: 60_000 });
await page.waitForTimeout(400);
await shotOf("import-dialog", imp);
const importedId = (await imp.getByRole("link", { name: "Open the course" }).getAttribute("href").catch(() => null))?.split("/").pop();
await page.keyboard.press("Escape");

// Brand kits, AI connections, account, admin.
await page.goto(`${base}/brand/${kitId}`);
await page.waitForTimeout(2500);
await shot("brand-kits");
await page.goto(base + "/settings/connections");
await shot("connections");
await page.goto(base + "/settings/account?tab=security");
await shot("account");
await page.goto(base + "/admin/members");
await shot("admin-members");
await page.goto(base + "/admin/settings");
await shot("admin-settings");
await page.goto(base + "/admin/audit");
await shot("admin-audit");

// Format presets and block defaults (help: format-presets). Nothing is saved: the quote
// default exists only on screen, so any leave-page prompt is accepted.
{
  const accept = (d) => d.accept().catch(() => {});
  page.on("dialog", accept);
  await page.goto(base + "/brand/presets");
  await page.getByRole("tabpanel").waitFor();
  await page.waitForTimeout(800);
  await shot("format-presets");
  const defaults = page.locator("section").filter({ has: page.getByRole("heading", { name: "Block defaults", exact: true }) });
  await defaults.getByLabel("Block type to set defaults for").selectOption({ label: "Quote" });
  await defaults.getByRole("button", { name: "Add", exact: true }).click();
  await defaults.locator("select").first().selectOption("large");
  await defaults.scrollIntoViewIfNeeded();
  await shotOf("block-defaults", defaults, 16);
  await page.goto(base + "/");
  page.off("dialog", accept);
}

// File review: a PDF shared on its own, with pinned comments (help: file-review).
{
  const { readFile } = await import("node:fs/promises");
  const pdf = await readFile(new URL("../../player/public/golden/meeting-planner.pdf", import.meta.url));
  const fr = await (await page.request.post(`${base}/api/file-reviews?name=meeting-planner.pdf&title=${encodeURIComponent("Meeting planner handout")}`, { headers: { "content-type": "application/pdf" }, data: pdf })).json();
  for (const [body, x, y] of [["Can we add a column for who owns each agenda item?", 0.72, 0.3], ["The footer text is hard to read: make it darker.", 0.3, 0.9]])
    await page.request.post(`${base}/api/file-reviews/${fr.id}/comments`, { data: { body, anchor: { page: 1, x, y } } });
  await page.goto(`${base}/review/files/${fr.id}`);
  await page.locator("#page-1 canvas").waitFor();
  await page.waitForTimeout(2000);
  await shot("file-review");
  await page.request.delete(`${base}/api/file-reviews/${fr.id}`);
}

if (translationId) await call("delete_course", { course_id: translationId, confirm_title: (await call("get_course", { course_id: translationId })).title });
if (importedId) await call("delete_course", { course_id: importedId, confirm_title: "Handling customer calls" });
await call("delete_course", { course_id: courseId, confirm_title: "The Art of Giving Feedback" });
for (const [id, title] of extra) await call("delete_course", { course_id: id, confirm_title: title });
await mcp.close();
await b.close();
void narratedId;
