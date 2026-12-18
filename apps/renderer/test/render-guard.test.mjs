// Previews and PDFs (POST /render, /pdf) can reach the player's own origin and nothing private beyond it.
// Runs the real renderer against a fake player whose "course" points at loopback, a LAN address, a hostname
// that resolves to loopback, another port on the player's host and an iframe. Usage: node test/render-guard.test.mjs
// (with Playwright's Chromium installed; NODE_OPTIONS=--import=<file> can swap in another browser).
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";

const R = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
let failed = 0;
const check = (ok, what) => (console.log(ok ? "✓" : "✗", what), ok || failed++);
const listen = (srv, host) => new Promise((r) => srv.listen(0, host, () => r(srv.address().port)));

// A "secret" internal service on every interface: any hit means the guard failed.
const hits = [];
const secret = createServer((req, res) => (hits.push(req.headers.host + req.url), res.writeHead(200, { "content-type": "image/gif" }), res.end(Buffer.from("R0lGODlhAQABAAAAACw=", "base64"))));
const sport = await listen(secret, "0.0.0.0");
const lan = Object.values(networkInterfaces()).flat().find((i) => i.family === "IPv4" && !i.internal && /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(i.address))?.address;

// The fake player: shows the posted course's image URLs and an iframe, like a real lesson would.
const assetHits = [];
const player = createServer((req, res) => {
  if (req.url.startsWith("/assets/")) return assetHits.push(req.url), res.writeHead(200, { "content-type": "image/gif" }), res.end(Buffer.from("R0lGODlhAQABAAAAACw=", "base64"));
  res.writeHead(200, { "content-type": "text/html" });
  res.end(`<!doctype html><body><script>
    addEventListener("message", (e) => {
      if (e.data?.type !== "cf:course" || document.querySelector(".cf-lesson")) return;
      const l = document.createElement("div"); l.className = "cf-lesson"; l.textContent = "Lesson";
      for (const u of e.data.course.urls) { const i = new Image(); i.src = u; l.append(i); }
      const f = document.createElement("iframe"); f.src = e.data.course.frame; l.append(f);
      document.body.append(l);
    });</script></body>`);
});
const pport = await listen(player, "127.0.0.1");

const RPORT = 33911;
const env = { ...process.env, PORT: String(RPORT), INTERNAL_SECRET: "test-secret", PLAYER_URL: `http://localhost:${pport}/index.html` };
const proc = spawn(process.execPath, [`${R}/server.mjs`], { env, stdio: ["ignore", "pipe", "pipe"] });
let log = "";
proc.stdout.on("data", (d) => (log += d)); proc.stderr.on("data", (d) => (log += d));
for (let i = 0; i < 50 && !log.includes("listening"); i++) await new Promise((r) => setTimeout(r, 100));

const urls = [`http://127.0.0.1:${sport}/loopback.gif`, `http://169.254.169.254/latest/meta-data/`, `http://localtest.me:${sport}/resolves-to-loopback.gif`, `/assets/course-image.gif`, `http://localhost:${sport}/same-host-other-port.gif`];
if (lan) urls.push(`http://${lan}:${sport}/lan.gif`);
const course = { urls, frame: lan ? `http://${lan}:${sport}/frame` : `http://127.0.0.1:${sport}/frame` };
const res = await fetch(`http://127.0.0.1:${RPORT}/render`, { method: "POST", headers: { "x-internal-secret": "test-secret", "content-type": "application/json" }, body: JSON.stringify({ course, lessonId: "l1" }) });
const body = Buffer.from(await res.arrayBuffer());
check(res.status === 200 && body[0] === 0xff && body[1] === 0xd8, `render still works: ${res.status}, ${body.length} bytes of JPEG`);
check(assetHits.includes("/assets/course-image.gif"), "course media on the player's own origin still loads");
check(hits.length === 0, `no request reached the internal service${hits.length ? `: ${hits.join(", ")}` : ""}${lan ? ` (tried loopback, ${lan}, a loopback hostname and an iframe)` : " (no LAN address found; tried loopback)"}`);
check(/Chromium sandbox (on|off)/.test(log), `sandbox status is logged: ${(log.match(/Chromium sandbox[^\n]*/) ?? ["(none)"])[0]}`);

proc.kill(); secret.close(); player.close();
console.log(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);
