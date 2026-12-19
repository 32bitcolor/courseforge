// The README's Training Deck screenshots (docs/readme/deck-*.jpg): a slide while presenting, the presenter
// view, "Ask the room" with answers coming in, and a phone answering. Builds a sample deck over MCP, then
// deletes it. The join address and its QR code show SHOWN_HOST (a placeholder, not localhost).
// Needs studio :3100 + collab :3200 with the player built into public/demo.
// Usage: node apps/studio/tests/readme-deck-shots.mjs docs/readme
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { chromium } from "@playwright/test";
import QRCode from "qrcode";

const base = process.env.STUDIO_URL ?? "http://localhost:3100";
const out = process.argv[2] ?? "docs/readme";
const jpg = (name) => ({ path: `${out}/${name}.jpg`, type: "jpeg", quality: 82 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOWN_HOST = process.env.SHOWN_HOST ?? "courses.example.com";

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
const page = await ctx.newPage();
await page.goto(base + "/login");
await page.fill("#email", "owner@courseforge.local");
await page.fill("#password", "dev-password-123");
await page.click("button:has-text('Sign in')");
await page.waitForURL(base + "/");
await page.goto(base + "/settings/connections");
await page.fill("#t-name", "README deck shots");
await page.click("button:has-text('Create token')");
const token = await page.locator('[role="status"] code').first().textContent();
const mcp = new Client({ name: "readme-deck-shots", version: "1.0.0" });
await mcp.connect(new StreamableHTTPClientTransport(new URL(base + "/mcp"), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
const call = async (name, args = {}) => {
  const r = await mcp.callTool({ name, arguments: args });
  const text = r.content.find((c) => c.type === "text")?.text ?? "";
  if (r.isError) throw new Error(`${name}: ${text}`);
  try { return JSON.parse(text.slice(text.search(/[[{]/))); } catch { return text; }
};

const TITLE = "Meetings that matter: team kickoff";
for (const c of (await call("list_courses")).courses ?? []) if (c.title === TITLE) await call("delete_course", { course_id: c.id, confirm_title: TITLE });
const ch = (id, text, correct) => ({ id, text: `<p>${text}</p>`, ...(correct && { correct: true }) });
const course = await call("create_course", {
  title: TITLE,
  format: "deck",
  lessons: [
    {
      title: "Why we're changing",
      blocks: [
        {
          type: "image",
          variant: "image-text",
          content: {
            image: { src: "/golden/cafe-meeting.jpg", alt: "A small team talking around a café table" },
            heading: "Fewer meetings, better ones",
            body: "<p>This quarter every recurring meeting gets an outcome, an owner and a five-minute close.</p>",
          },
          notes: "Open with the number: we spend eleven hours a week in meetings.\n\nAsk who left their last meeting knowing what happens next.",
        },
        {
          type: "stats",
          variant: "row",
          content: { items: [{ id: "s1", value: 11, suffix: " hrs", label: "a week in meetings, per person" }, { id: "s2", value: 38, suffix: "%", label: "end without a clear next step" }, { id: "s3", value: 5, suffix: " min", label: "to close a meeting well" }] },
          notes: "Let the numbers land. Don't read them out.",
        },
        {
          type: "knowledge-check",
          content: { kind: "single", question: "<p>What should every meeting invitation start with?</p>", choices: [ch("c-outcome", "The outcome we want", true), ch("c-agenda", "A list of topics"), ch("c-people", "Who's coming")] },
          notes: "Ask the room. Give them twenty seconds, then show the answer.",
        },
        {
          type: "list",
          variant: "numbered",
          content: { heading: "The five-minute close", items: [{ id: "l1", text: "<p>What did we decide?</p>" }, { id: "l2", text: "<p>Who owns each next step?</p>" }, { id: "l3", text: "<p>What do we tell people who weren't here?</p>" }] },
          notes: "Demo it on this meeting before we finish.",
        },
      ],
    },
  ],
});
await call("update_course", { course_id: course.id, cover: { image: { src: "/golden/long-table.jpg", alt: "" } } });

const phones = [];
try {
  // Presenting: the deck in its own tab.
  const present = await ctx.newPage();
  await present.goto(`${base}/demo/index.html?src=/api/courses/${course.id}/export&present=${course.id}#/slide/1`);
  await present.locator(".cf-deck").waitFor({ timeout: 20000 });
  const next = () => present.getByRole("button", { name: "Next slide" }).click();
  const goTo = async (text) => {
    for (let i = 0; i < 10; i++) {
      if (await present.locator(".cf-slide").getByText(text).first().waitFor({ timeout: 1500 }).then(() => true, () => false)) return;
      await next();
      await sleep(600);
    }
    throw new Error(`no slide with "${text}"`);
  };
  await goTo("Fewer meetings, better ones");
  await sleep(1500);
  await present.screenshot(jpg("deck-slide"));

  // The presenter view follows the deck.
  await goTo("a week in meetings");
  const [presenter] = await Promise.all([ctx.waitForEvent("page"), present.getByRole("button", { name: "Presenter view" }).click()]);
  await presenter.setViewportSize({ width: 1440, height: 900 });
  await presenter.locator(".cf-presenter").waitFor({ timeout: 15000 });
  await presenter.getByText("Let the numbers land.").waitFor();
  await sleep(1500);
  await presenter.screenshot(jpg("deck-presenter"));
  await presenter.close();

  // Ask the room: four phones join and answer.
  await goTo("What should every meeting invitation start with?");
  await present.getByRole("button", { name: /Ask the room/ }).click();
  const overlay = present.locator(".cf-checkpoint");
  const code = (await overlay.locator(".cf-checkpoint__code").textContent()).trim();
  for (const pick of ["The outcome we want", "The outcome we want", "The outcome we want", "A list of topics"]) {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
    const p = await c.newPage();
    phones.push(p);
    await p.goto(`${base}/join/${code}`);
    await p.getByRole("heading", { name: /invitation start with/ }).waitFor();
    await p.getByLabel(pick).check();
    await p.getByRole("button", { name: /Send answer/ }).click();
    await p.getByRole("status").filter({ hasText: "Sent." }).waitFor();
  }
  for (let i = 0; i < 40 && !(await overlay.locator(".cf-checkpoint__count").textContent()).includes("4"); i++) await sleep(200);
  const qr = await QRCode.toDataURL(`https://${SHOWN_HOST}/join/${code}`, { margin: 1, width: 440, errorCorrectionLevel: "M" });
  await overlay.evaluate((el, [host, src]) => {
    el.querySelector(".cf-checkpoint__joinat strong").textContent = `${host}/join`;
    const img = el.querySelector(".cf-checkpoint__qr");
    img.src = src;
    return img.decode();
  }, [SHOWN_HOST, qr]);
  await sleep(1200);
  await present.screenshot(jpg("deck-ask-the-room"));
  await phones[0].screenshot({ ...jpg("deck-phone"), clip: { x: 0, y: 0, width: 390, height: 540 } });
  await overlay.getByRole("button", { name: "Close" }).click().catch(() => {});
} finally {
  for (const p of phones) await p.context().close();
  await call("delete_course", { course_id: course.id, confirm_title: TITLE });
  await mcp.close();
  await browser.close();
}
