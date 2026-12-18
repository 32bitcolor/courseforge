// Runs the studio's end-to-end scripts one after another against a running stack (tests/ci/stack.sh), each with a
// time limit. A script fails if it exits non-zero (a ✗ check sets the exit code; a crash does too). Prints a
// summary and the end of each failing script's output; every script's full output is kept in $CI_LOGS/e2e.
// Usage: node tests/ci/run-e2e.mjs [name …]   (default: all of SCRIPTS below)
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Scripts that need only the stack. Left out: lti, moodle (the Moodle lab), lms (an LRS), file-review (fixture
 * videos and PDFs), brand (live font downloads), tenant-signup (a server started in sign-up mode), selfhost-smoke
 * (Docker), studio-step4 (needs an UPLOAD_FILE) and perf.bench.
 */
const SCRIPTS = [
  "help", "keep-original", "security", "oauth", "mcp", "mcp-app", "mcp-parity", "library-mcp", "library-banks",
  "studio-editor", "studio-collab", "authors-menu", "canvas", "drop-media", "format-presets", "import", "parity",
  "quiz", "questions-t2", "question-results", "scenario", "story", "storyline", "storyline-tracking", "translations",
  "source-content", "review", "review-requests", "share-links", "live", "deck", "deck-checkpoints", "admin",
  "password-reset", "sso",
];
const LIMIT_MS = 10 * 60_000;

const here = new URL("..", import.meta.url).pathname; // apps/studio/tests/
const out = join(process.env.CI_LOGS ?? join(tmpdir(), "cf-e2e"), "e2e");
mkdirSync(out, { recursive: true });
const only = process.argv.slice(2);
const list = only.length ? only : SCRIPTS;

const run = (name) =>
  new Promise((resolve) => {
    const dir = join(out, name);
    mkdirSync(dir, { recursive: true });
    const started = Date.now();
    let text = "";
    const child = spawn(process.execPath, [join(here, `${name}.e2e.mjs`), dir], { cwd: join(here, ".."), env: process.env });
    child.stdout.on("data", (d) => (text += d));
    child.stderr.on("data", (d) => (text += d));
    const timer = setTimeout(() => (text += `\n[timed out after ${LIMIT_MS / 60_000} minutes]\n`, child.kill("SIGKILL")), LIMIT_MS);
    child.on("close", (code) => {
      clearTimeout(timer);
      writeFileSync(join(dir, "output.txt"), text);
      const checks = (text.match(/^\s*✓/gm) ?? []).length;
      const failed = (text.match(/^\s*✗/gm) ?? []).length;
      resolve({ name, ok: code === 0 && failed === 0, code, checks, failed, secs: Math.round((Date.now() - started) / 1000), text });
    });
  });

const results = [];
for (const name of list) {
  const r = await run(name);
  results.push(r);
  console.log(`${r.ok ? "✓" : "✗"} ${name.padEnd(20)} ${String(r.checks).padStart(3)} checks${r.failed ? `, ${r.failed} failed` : ""}${r.code ? ` (exit ${r.code})` : ""}  ${r.secs}s`);
}

const bad = results.filter((r) => !r.ok);
for (const r of bad) {
  console.log(`\n::group::${r.name}: end of output`);
  console.log(r.text.split("\n").slice(-60).join("\n"));
  console.log("::endgroup::");
}
console.log(`\n${results.length - bad.length} of ${results.length} scripts passed${bad.length ? `; failed: ${bad.map((r) => r.name).join(", ")}` : ""}. Output: ${out}`);
if (bad.length) process.exitCode = 1;
