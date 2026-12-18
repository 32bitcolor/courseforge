// A local forward proxy for browsing untrusted sites (brand scrapes, app captures).
//
// The route checks in scrape.mjs / capture.mjs look a hostname up and refuse private addresses, but Chromium
// then resolves the name again itself: a hostname that answers with a public address first and a private one
// second (DNS rebinding) would slip through. Behind this proxy Chromium does no DNS of its own: every
// request (http, https via CONNECT, websockets) is resolved here once, refused if any address is private, and
// connected to exactly the address that was checked.
import { lookup } from "node:dns/promises";
import { createServer, request as httpRequest } from "node:http";
import { connect, isIP } from "node:net";
import { isPrivate } from "./private-ip.mjs";

/**
 * The one public address to connect to for host, or an error if it is (or resolves to) a private one.
 * `trusted` skips the check (the renderer's own player origin, which is internal by design).
 */
export async function vettedAddress(host, trusted = false) {
  const h = String(host).replace(/^\[|\]$/g, "");
  // Connect by name and let Node pick the address family (localhost may answer ::1 and 127.0.0.1).
  if (trusted) return { address: h, family: isIP(h) || undefined };
  if (isIP(h)) {
    if (isPrivate(h)) throw new Error("private address");
    return { address: h, family: isIP(h) };
  }
  const addrs = await lookup(h, { all: true });
  if (!addrs.length) throw new Error("not found");
  if (addrs.some((a) => isPrivate(a.address))) throw new Error("private address");
  return addrs[0];
}

const refuse = (res) => {
  res.writeHead(403, { "content-type": "text/plain", connection: "close" });
  res.end("CourseForge renderer: that address isn't public.");
};

const started = new Map();
const hostKey = (host, port) => `${String(host).replace(/^\[|\]$/g, "").toLowerCase()}:${port}`;

/**
 * Start a proxy once per allow list; resolves to its URL (http://127.0.0.1:<port>). `allow` lists exact
 * "host:port" origins that may be private (the preview renderer's player); everything else must be public.
 */
export function guardProxy({ allow = [] } = {}) {
  const allowed = new Set(allow.map((a) => a.toLowerCase()));
  const key = [...allowed].sort().join(",");
  if (!started.has(key)) started.set(key, new Promise((resolve, reject) => {
    const server = createServer(async (req, res) => {
      // Plain http: the request line carries an absolute URL.
      let url;
      try {
        url = new URL(req.url);
      } catch {
        return refuse(res);
      }
      if (url.protocol !== "http:") return refuse(res);
      let to;
      try {
        to = await vettedAddress(url.hostname, allowed.has(hostKey(url.hostname, url.port || 80)));
      } catch {
        return refuse(res);
      }
      const headers = { ...req.headers };
      delete headers["proxy-connection"];
      delete headers["proxy-authorization"];
      const up = httpRequest({ host: to.address, family: to.family, port: url.port || 80, method: req.method, path: url.pathname + url.search, headers, setHost: false }, (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      });
      up.on("error", () => (res.headersSent ? res.destroy() : (res.writeHead(502), res.end())));
      req.pipe(up);
    });
    // https and websockets: CONNECT host:port, then a raw tunnel to the vetted address.
    server.on("connect", async (req, socket, head) => {
      socket.on("error", () => {});
      const m = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(req.url ?? "");
      let to;
      try {
        if (!m) throw new Error("bad target");
        to = await vettedAddress(m[1], allowed.has(hostKey(m[1], m[2])));
      } catch {
        return socket.end("HTTP/1.1 403 Forbidden\r\nconnection: close\r\n\r\n");
      }
      const up = connect({ host: to.address, port: Number(m[2]), family: to.family }, () => {
        socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head?.length) up.write(head);
        up.pipe(socket);
        socket.pipe(up);
      });
      up.on("error", () => socket.destroy());
      socket.on("close", () => up.destroy());
    });
    server.on("error", reject);
    // Loopback only: nothing else can use it.
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`));
  }));
  return started.get(key);
}

/** Playwright context options that send everything through the proxy (loopback included: Chromium skips the proxy for it by default). */
export async function guardedContextOptions() {
  return { proxy: { server: await guardProxy(), bypass: "<-loopback>" } };
}
