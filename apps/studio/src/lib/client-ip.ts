// The visitor's address, as recorded in sessions and the audit log and used by the per-network limits.
//
// Every hop can only append to X-Forwarded-For, and a client can send any value it likes, so the left of the
// header proves nothing. Read it from the right instead: skip the hops we trust (the edge, a load balancer
// or tunnel in front of it) and take the first address that isn't one of them. The edge in front of the
// studio sets or appends the address it saw, so that last entry is never the client's own say-so.
//
// TRUSTED_PROXIES lists the hops to skip: comma-separated addresses or CIDR ranges, or "private" (the
// default) for loopback, RFC 1918, CGNAT and IPv6 unique-local addresses, which covers Docker networks and a
// load balancer or tunnel inside a private network. CF-Connecting-IP is only believed with
// TRUST_CF_CONNECTING_IP=1, for servers that only Cloudflare can reach.
import { isIP } from "node:net";

type HeaderSource = { get(name: string): string | null };

const PRIVATE = ["127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "::1/128", "fc00::/7"];

/** An address without brackets, port or IPv4-mapped prefix; "" when it isn't an IP address. */
export function normalizeIp(raw: string): string {
  let s = raw.trim().toLowerCase();
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(s);
  if (bracketed) s = bracketed[1]!;
  else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(s)) s = s.replace(/:\d+$/, "");
  s = s.replace(/%.*$/, "");
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (mapped) s = mapped[1]!;
  return isIP(s) ? s : "";
}

function toBits(ip: string): { v: 4 | 6; bits: bigint } {
  if (isIP(ip) === 4) return { v: 4, bits: ip.split(".").reduce((n, p) => (n << 8n) | BigInt(Number(p)), 0n) };
  const [head, tail = ""] = ip.split("::");
  const a = head ? head.split(":") : [];
  const b = ip.includes("::") ? (tail ? tail.split(":") : []) : [];
  const groups = ip.includes("::") ? [...a, ...Array(8 - a.length - b.length).fill("0"), ...b] : a;
  return { v: 6, bits: groups.reduce((n, g) => (n << 16n) | BigInt(parseInt(g || "0", 16)), 0n) };
}

type Range = { v: 4 | 6; base: bigint; mask: bigint };

function parseRange(entry: string): Range | null {
  const [addr, len] = entry.trim().split("/");
  const ip = normalizeIp(addr ?? "");
  if (!ip) return null;
  const { v, bits } = toBits(ip);
  const width = v === 4 ? 32 : 128;
  const prefix = len === undefined ? width : Number(len);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > width) return null;
  const mask = prefix === 0 ? 0n : ((1n << BigInt(prefix)) - 1n) << BigInt(width - prefix);
  return { v, base: bits & mask, mask };
}

/** A matcher for a TRUSTED_PROXIES value ("private" expands to the private ranges). Unparseable entries are ignored. */
export function trustedMatcher(spec: string | undefined): (ip: string) => boolean {
  const entries = (spec?.trim() ? spec : "private").split(",").flatMap((e) => (e.trim().toLowerCase() === "private" ? PRIVATE : [e]));
  const ranges = entries.map(parseRange).filter((r): r is Range => r !== null);
  return (ip) => {
    const n = normalizeIp(ip);
    if (!n) return false;
    const { v, bits } = toBits(n);
    return ranges.some((r) => r.v === v && (bits & r.mask) === r.base);
  };
}

/** The client's address from request headers (see the top of this file). "" when none can be told. */
export function pickClientIp(h: HeaderSource, opts: { trusted: (ip: string) => boolean; trustCfConnectingIp?: boolean }): string {
  if (opts.trustCfConnectingIp) {
    const cf = normalizeIp(h.get("cf-connecting-ip") ?? "");
    if (cf) return cf;
  }
  const hops = (h.get("x-forwarded-for") ?? "").split(",").map(normalizeIp).filter(Boolean);
  for (let i = hops.length - 1; i >= 0; i--) if (!opts.trusted(hops[i]!)) return hops[i]!;
  // Every hop is trusted (a request from inside the network): the farthest one is the best we know.
  return hops[0] ?? "";
}

let fromEnv: { spec: string | undefined; trusted: (ip: string) => boolean } | undefined;

/** pickClientIp with this server's settings (TRUSTED_PROXIES, TRUST_CF_CONNECTING_IP). */
export function clientIpFrom(h: HeaderSource): string {
  const spec = process.env.TRUSTED_PROXIES;
  if (!fromEnv || fromEnv.spec !== spec) fromEnv = { spec, trusted: trustedMatcher(spec) };
  return pickClientIp(h, { trusted: fromEnv.trusted, trustCfConnectingIp: process.env.TRUST_CF_CONNECTING_IP === "1" }).slice(0, 64);
}
