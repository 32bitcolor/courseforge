import { describe, expect, it } from "vitest";
import { normalizeIp, pickClientIp, trustedMatcher } from "./client-ip";

const headers = (h: Record<string, string>) => ({ get: (n: string) => h[n.toLowerCase()] ?? null });
const privateHops = trustedMatcher(undefined);

describe("trustedMatcher", () => {
  it("trusts private networks by default", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.18.0.5", "192.168.1.9", "100.64.0.1", "::1", "fd00::5", "::ffff:10.0.0.1"]) expect(privateHops(ip)).toBe(true);
    for (const ip of ["203.0.113.7", "8.8.8.8", "172.32.0.1", "2001:4860::8888", "198.51.100.20", "not-an-ip", ""]) expect(privateHops(ip)).toBe(false);
  });
  it("takes explicit addresses and ranges, alone or with private", () => {
    const only = trustedMatcher("203.0.113.0/24, 2001:db8::/32");
    expect(only("203.0.113.9")).toBe(true);
    expect(only("2001:db8::1")).toBe(true);
    expect(only("10.0.0.1")).toBe(false);
    const both = trustedMatcher("private,198.51.100.7");
    expect(both("198.51.100.7")).toBe(true);
    expect(both("198.51.100.8")).toBe(false);
    expect(both("10.0.0.1")).toBe(true);
  });
  it("ignores entries it can't read", () => {
    const m = trustedMatcher("nonsense, 10.0.0.0/99, 192.0.2.1");
    expect(m("192.0.2.1")).toBe(true);
    expect(m("10.0.0.1")).toBe(false);
  });
});

describe("normalizeIp", () => {
  it("drops ports, brackets, zones and the IPv4-mapped prefix", () => {
    expect(normalizeIp(" 203.0.113.7:443 ")).toBe("203.0.113.7");
    expect(normalizeIp("[2001:db8::1]:8080")).toBe("2001:db8::1");
    expect(normalizeIp("fe80::1%eth0")).toBe("fe80::1");
    expect(normalizeIp("::FFFF:203.0.113.7")).toBe("203.0.113.7");
    expect(normalizeIp("unknown")).toBe("");
  });
});

describe("pickClientIp", () => {
  const pick = (h: Record<string, string>, cf = false) => pickClientIp(headers(h), { trusted: privateHops, trustCfConnectingIp: cf });

  it("ignores what the client wrote at the left of X-Forwarded-For", () => {
    // Client sent "1.2.3.4"; the load balancer appended the real address, then the edge appended the load balancer.
    expect(pick({ "x-forwarded-for": "1.2.3.4, 203.0.113.7, 10.0.4.20" })).toBe("203.0.113.7");
  });
  it("takes the address the edge saw when nothing trusted is in front of it", () => {
    expect(pick({ "x-forwarded-for": "203.0.113.7" })).toBe("203.0.113.7");
    expect(pick({ "x-forwarded-for": "8.8.8.8, 203.0.113.7" })).toBe("203.0.113.7");
  });
  it("falls back to the farthest hop when every hop is trusted", () => {
    expect(pick({ "x-forwarded-for": "192.168.1.5, 172.18.0.3" })).toBe("192.168.1.5");
  });
  it("skips junk entries", () => {
    expect(pick({ "x-forwarded-for": "203.0.113.7, unknown, 10.0.0.2" })).toBe("203.0.113.7");
    expect(pick({})).toBe("");
  });
  it("only believes CF-Connecting-IP when told to", () => {
    const h = { "cf-connecting-ip": "1.2.3.4", "x-forwarded-for": "203.0.113.7" };
    expect(pick(h)).toBe("203.0.113.7");
    expect(pick(h, true)).toBe("1.2.3.4");
    expect(pick({ "cf-connecting-ip": "garbage", "x-forwarded-for": "203.0.113.7" }, true)).toBe("203.0.113.7");
  });
  it("ignores X-Real-IP, which a client can send", () => {
    expect(pick({ "x-real-ip": "1.2.3.4" })).toBe("");
  });
});
