import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { PUBLIC_URL } from "./mcp/server";

export const ACCESS_TTL = 60 * 60; // 1 hour
export const REFRESH_TTL = 60 * 60 * 24 * 30; // 30 days
export const CODE_TTL_MS = 10 * 60 * 1000;

export const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type, authorization, mcp-protocol-version" };
export const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...CORS, ...extra } });
export const oauthError = (error: string, description: string, status = 400) => json({ error, error_description: description }, status);

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const pkceS256 = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");
export const newCode = () => randomBytes(32).toString("base64url");

export function authorizationServerMetadata() {
  return {
    issuer: PUBLIC_URL,
    authorization_endpoint: `${PUBLIC_URL}/oauth/authorize`,
    token_endpoint: `${PUBLIC_URL}/oauth/token`,
    registration_endpoint: `${PUBLIC_URL}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_basic", "client_secret_post"],
    scopes_supported: ["courses"],
  };
}

export function protectedResourceMetadata() {
  return {
    resource: `${PUBLIC_URL}/mcp`,
    authorization_servers: [PUBLIC_URL],
    scopes_supported: ["courses"],
    bearer_methods_supported: ["header"],
    resource_name: "CourseForge",
  };
}

/** Redirect URIs must be https, or http on localhost (for desktop/CLI clients). */
export function validRedirect(u: string): boolean {
  try {
    const url = new URL(u);
    if (url.hash) return false;
    return url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) || /^[a-z][a-z0-9+.-]*:$/.test(url.protocol) && !["http:", "javascript:", "vbscript:", "data:", "file:", "blob:", "about:", "filesystem:", "ws:", "wss:"].includes(url.protocol);
  } catch {
    return false;
  }
}
