// CourseForge renderer: screenshots a lesson in the real player (headless Chromium),
// so AI agents can check what they built (MCP render_preview). Internal service.
//   POST /render  { course, lessonId, device: desktop|tablet|mobile, section }  → image/jpeg
//   POST /pdf     { course, format: A4|Letter }  → application/pdf (the whole course, print mode)
//   POST /scrape  { url }  → SiteFacts JSON (brand import; see scrape.mjs)
//   POST /inspect { profile, recipe, points, texts } → element chains under points, where texts appear, frames
//   GET /progress?id=<jobId> → a discovery's progress { phase, found, queued, checking }
//   POST /discover { profile, maxPages, maxDepth, budgetMs, exclude, jobId } → { pages: [{ url, route, title, heading, depth }], truncated, skipped, session }
//   POST /capture { profile, recipe } → { image (base64 PNG), session, url, title, ignore } (see capture.mjs)
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { scrape } from "./scrape.mjs";
import { capture, discover, discoveryProgress, inspect } from "./capture.mjs";
import { guardProxy } from "./guard-proxy.mjs";

const PORT = Number(process.env.PORT ?? 3300);
const PLAYER_URL = process.env.PLAYER_URL ?? "http://localhost:3100/demo/index.html";
const SECRET = process.env.INTERNAL_SECRET ?? "";
const DEVICES = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, section: 1800 },
  tablet: { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 1, section: 2200 },
  mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5, section: 2400 },
};

// Development and tests only (as for captures): let previews reach private addresses.
const ALLOW_PRIVATE = process.env.CAPTURE_ALLOW_PRIVATE === "1";
// Chromium's own sandbox: "auto" (default) uses it where the container allows and says so in the log when it
// can't; "on" refuses to run without it; "off" never tries.
const SANDBOX = (process.env.CHROMIUM_SANDBOX ?? "auto").toLowerCase();
const ARGS = ["--disable-dev-shm-usage", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"];

async function launch() {
  if (SANDBOX !== "off") {
    try {
      const b = await chromium.launch({ args: ARGS, chromiumSandbox: true });
      console.log("renderer: Chromium sandbox on");
      return b;
    } catch (e) {
      if (SANDBOX === "on") throw e;
      console.warn(`renderer: Chromium sandbox unavailable, running without it (${String(e?.message ?? e).split("\n")[0].slice(0, 200)}). Set CHROMIUM_SANDBOX=off to skip the attempt, or allow it with the container's seccomp profile.`);
    }
  }
  console.log("renderer: Chromium sandbox off");
  return chromium.launch({ args: ARGS, chromiumSandbox: false });
}

let browser;
const getBrowser = async () => (browser?.isConnected() ? browser : (browser = await launch()));

/**
 * Previews and PDFs go through the guard proxy like scrapes and captures. Only the player's own origin
 * (PLAYER_URL, which also serves course media) may be internal; anything else a course points at (image
 * addresses, embeds, code blocks) must be public, so a course can't make the renderer fetch, and screenshot,
 * private addresses such as the cloud metadata service or other machines on the network.
 */
async function playerContextOptions() {
  if (ALLOW_PRIVATE) return {};
  const u = new URL(PLAYER_URL);
  const origin = `${u.hostname.replace(/^\[|\]$/g, "")}:${u.port || (u.protocol === "https:" ? 443 : 80)}`;
  return { proxy: { server: await guardProxy({ allow: [origin] }), bypass: "<-loopback>" } };
}

async function render({ course, lessonId, device = "desktop", section = 1 }) {
  const d = DEVICES[device] ?? DEVICES.desktop;
  const ctx = await (await getBrowser()).newContext({ ...(await playerContextOptions()), viewport: d.viewport, deviceScaleFactor: d.deviceScaleFactor, reducedMotion: "reduce" });
  try {
    const page = await ctx.newPage();
    await page.goto(`${PLAYER_URL}?embed=1#/lesson/${encodeURIComponent(lessonId)}`, { waitUntil: "domcontentloaded", timeout: 20_000 });
    // Post the course until the player has rendered it (it listens once its chunks load).
    for (let i = 0; i < 50; i++) {
      await page.evaluate((c) => window.postMessage({ type: "cf:course", course: c }, location.origin), course);
      if (await page.locator(".cf-lesson, .cf-cover").count()) break;
      await page.waitForTimeout(200);
    }
    await page.waitForSelector(".cf-lesson", { timeout: 10_000 });
    // Open every Continue gate that can be opened, so the whole lesson is visible.
    for (let i = 0; i < 12; i++) {
      const btn = page.locator(".cf-btn--continue:not([disabled])");
      if (!(await btn.count())) break;
      await btn.first().click();
      await page.waitForTimeout(150);
    }
    // Reveal everything (scrolled-past blocks enter immediately), then wait for images.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(500);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForFunction(() => [...document.images].every((img) => img.complete), null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(400);
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    const sections = Math.min(10, Math.max(1, Math.ceil(height / d.section)));
    const s = Math.min(Math.max(1, section), sections);
    const y = (s - 1) * d.section;
    // Grow the viewport to the requested section so sticky/fixed chrome (the sidebar) spans it.
    await page.setViewportSize({ width: d.viewport.width, height: Math.min(height, y + d.section) });
    await page.waitForTimeout(150);
    const image = await page.screenshot({ type: "jpeg", quality: 72, fullPage: true, clip: { x: 0, y, width: d.viewport.width, height: Math.min(d.section, height - y) } });
    return { image, sections };
  } finally {
    await ctx.close();
  }
}

/** The whole course as a PDF (print mode of the real player). */
async function pdf({ course, format = "A4" }) {
  // A Training Deck prints one 16:9 slide per page (the player sets @page to the slide's size).
  const deck = course?.format === "deck";
  const ctx = await (await getBrowser()).newContext({ ...(await playerContextOptions()), viewport: deck ? { width: 1280, height: 720 } : { width: 1000, height: 1400 }, reducedMotion: "reduce" });
  try {
    const page = await ctx.newPage();
    await page.goto(`${PLAYER_URL}?embed=1&print=1`, { waitUntil: "domcontentloaded", timeout: 20_000 });
    for (let i = 0; i < 50; i++) {
      await page.evaluate((c) => window.postMessage({ type: "cf:course", course: c }, location.origin), course);
      if (await page.locator(".cf-print").count()) break;
      await page.waitForTimeout(200);
    }
    // Scroll through once so lazily loaded images load, then wait for the player's ready signal.
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0; y < height; y += 1200) await page.evaluate((y) => window.scrollTo(0, y), y);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.evaluate(() => document.querySelectorAll("img[loading=lazy]").forEach((i) => (i.loading = "eager")));
    await page.waitForFunction(() => document.body.dataset.printReady === "true", null, { timeout: 30_000 });
    await page.waitForFunction(() => [...document.images].every((img) => img.complete), null, { timeout: 15_000 }).catch(() => {});
    const title = String(course.title ?? "").replace(/[<>&]/g, "");
    if (deck) return await page.pdf({ width: "1280px", height: "720px", printBackground: true, margin: { top: "0", bottom: "0", left: "0", right: "0" }, preferCSSPageSize: true });
    return await page.pdf({
      format: format === "Letter" ? "Letter" : "A4",
      printBackground: true,
      margin: { top: "14mm", bottom: "16mm", left: "12mm", right: "12mm" },
      displayHeaderFooter: true,
      headerTemplate: "<span></span>",
      footerTemplate: `<div style="width:100%;font:9px system-ui,sans-serif;color:#777;padding:0 12mm;display:flex;justify-content:space-between"><span>${title}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
    });
  } finally {
    await ctx.close();
  }
}

/** A capture or discovery error: plain text, or JSON with a (fields-masked) screenshot of where sign-in stopped. */
function failed(res, e) {
  const message = String(e?.message ?? e).slice(0, 700);
  if (!e?.screenshot) return (res.statusCode = 422), res.end(message);
  res.writeHead(422, { "content-type": "application/json" });
  return res.end(JSON.stringify({ error: message, screenshot: e.screenshot.toString("base64") }));
}

createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") return res.end("ok");
  if (req.method === "GET" && req.url?.startsWith("/progress?")) {
    if (!SECRET || req.headers["x-internal-secret"] !== SECRET) return (res.statusCode = 403), res.end("forbidden");
    const id = new URL(req.url, "http://x").searchParams.get("id") ?? "";
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify(discoveryProgress.get(id) ?? null));
  }
  if (req.method !== "POST" || !["/render", "/scrape", "/pdf", "/capture", "/discover", "/inspect"].includes(req.url)) return (res.statusCode = 404), res.end();
  if (!SECRET || req.headers["x-internal-secret"] !== SECRET) return (res.statusCode = 403), res.end("forbidden");
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 20_000_000) return (res.statusCode = 413), res.end("too large");
  }
  if (req.url === "/pdf") {
    try {
      const file = await pdf(JSON.parse(body));
      res.writeHead(200, { "content-type": "application/pdf" });
      return res.end(file);
    } catch (e) {
      res.statusCode = 500;
      return res.end(String(e?.message ?? e).slice(0, 300));
    }
  }
  if (req.url === "/capture") {
    try {
      const r = await capture(getBrowser, JSON.parse(body));
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ...r, image: r.image.toString("base64") }));
    } catch (e) {
      return failed(res, e);
    }
  }
  if (req.url === "/inspect") {
    try {
      const r = await inspect(getBrowser, JSON.parse(body));
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify(r));
    } catch (e) {
      return failed(res, e);
    }
  }
  if (req.url === "/discover") {
    try {
      const r = await discover(getBrowser, JSON.parse(body));
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify(r));
    } catch (e) {
      return failed(res, e);
    }
  }
  if (req.url === "/scrape") {
    try {
      const facts = await scrape(getBrowser, JSON.parse(body));
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify(facts));
    } catch (e) {
      res.statusCode = 422;
      return res.end(String(e?.message ?? e).slice(0, 300));
    }
  }
  try {
    const { image, sections } = await render(JSON.parse(body));
    res.writeHead(200, { "content-type": "image/jpeg", "x-sections": String(sections) });
    res.end(image);
  } catch (e) {
    res.statusCode = 500;
    res.end(String(e?.message ?? e).slice(0, 300));
  }
}).listen(PORT, () => console.log(`renderer listening on :${PORT}`));

for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, async () => (await browser?.close(), process.exit(0)));
