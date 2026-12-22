/**
 * Koffers Edge Security Module
 * - Verifies Cloudflare Zero Trust Access JWTs (Cf-Access-Jwt-Assertion) using Web Crypto RS256 + JWKS
 * - Enforces an email allowlist, or the member list of a hosted instance (defense in depth)
 * - Injects strict CSP & OWASP HTTP security headers on every response
 * - Enforces same-origin CSRF checks on mutating API calls
 */

const JWKS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
let jwksCache = { url: null, keys: null, fetchedAt: 0 };

export const SECURITY_HEADERS = {
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "upgrade-insecure-requests"
  ].join("; "),
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Robots-Tag": "noindex, nofollow, noarchive"
};

export function applySecurityHeaders(response, { isApi = false } = {}) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    headers.set(k, v);
  }
  if (isApi) {
    headers.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
    headers.set("Pragma", "no-cache");
  } else {
    // Revalidate the page and its assets together after a Worker deployment.
    headers.set("Cache-Control", "private, no-cache, must-revalidate");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export function jsonResponse(data, status = 200) {
  const res = new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
  return applySecurityHeaders(res, { isApi: true });
}

export function checkSameOrigin(request) {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return true;
  }
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  if (!origin) return false;
  return origin === url.origin;
}

function base64UrlToUint8Array(b64url) {
  const padded = b64url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b64url.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeJwtPart(part) {
  const bytes = base64UrlToUint8Array(part);
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function fetchJwks(teamDomain) {
  const cleanDomain = teamDomain.replace(/\/+$/, "");
  const certsUrl = `${cleanDomain}/cdn-cgi/access/certs`;
  const now = Date.now();
  if (jwksCache.url === certsUrl && jwksCache.keys && now - jwksCache.fetchedAt < JWKS_CACHE_TTL_MS) {
    return jwksCache.keys;
  }
  const resp = await fetch(certsUrl, { cf: { cacheTtl: 300, cacheEverything: true } });
  if (!resp.ok) {
    throw new Error(`Failed to fetch Cloudflare Access JWKS (${resp.status})`);
  }
  const body = await resp.json();
  if (!body || !Array.isArray(body.keys)) {
    throw new Error("Invalid JWKS response from Cloudflare Access");
  }
  jwksCache = { url: certsUrl, keys: body.keys, fetchedAt: now };
  return body.keys;
}

function parseCookie(cookieHeader, name) {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const p of parts) {
    const [k, ...rest] = p.trim().split("=");
    if (k === name) return rest.join("=");
  }
  return null;
}

/**
 * Verifies Cloudflare Access JWT assertion.
 * Returns { ok: boolean, email?: string, mode: string, error?: string, status?: number }
 */
export async function verifyCloudflareAccess(request, env) {
  const requireAccess = String(env.REQUIRE_CF_ACCESS || "true").toLowerCase() !== "false";

  if (!requireAccess) {
    // Never serve a vault to the internet because of one wrong setting.
    if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(request.url).hostname)) {
      return { ok: false, status: 503, mode: "misconfigured", error: "REQUIRE_CF_ACCESS=false only works on localhost." };
    }
    return { ok: true, email: "local-dev@koffers.local", mode: "dev-bypass" };
  }

  const teamDomain = (env.CF_ACCESS_TEAM_DOMAIN || "").trim().replace(/\/+$/, "");
  const expectedAud = (env.CF_ACCESS_AUD || "").trim();

  const hosted = env.KOFFERS_HOSTED === "true";
  const hasList = hosted ? Boolean(env.KOFFERS_VAULT) : (env.ALLOWED_EMAILS || "").split(",").some(s => s.trim());
  if (!teamDomain || !expectedAud || !hasList) {
    return {
      ok: false,
      status: 503,
      mode: "misconfigured",
      error: "Cloudflare Access is required (REQUIRE_CF_ACCESS=true), but configure CF_ACCESS_TEAM_DOMAIN, CF_ACCESS_AUD and ALLOWED_EMAILS."
    };
  }

  const token =
    request.headers.get("Cf-Access-Jwt-Assertion") ||
    parseCookie(request.headers.get("Cookie"), "CF_Authorization");

  if (!token) {
    return {
      ok: false,
      status: 401,
      mode: "cf-access",
      error: "Missing Cloudflare Access token. Ensure this Worker is protected by a Cloudflare Zero Trust Access application."
    };
  }

  try {
    const parts = token.split(".");
    if (parts.length !== 3) {
      return { ok: false, status: 401, mode: "cf-access", error: "Malformed JWT." };
    }
    const [headerB64, payloadB64, sigB64] = parts;
    const header = decodeJwtPart(headerB64);
    const payload = decodeJwtPart(payloadB64);

    if (header.alg !== "RS256" || !header.kid) {
      return { ok: false, status: 401, mode: "cf-access", error: "Unsupported JWT algorithm." };
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== "number" || payload.exp <= nowSec) {
      return { ok: false, status: 401, mode: "cf-access", error: "Access token expired." };
    }
    if (typeof payload.nbf === "number" && payload.nbf > nowSec + 60) {
      return { ok: false, status: 401, mode: "cf-access", error: "Access token not yet valid." };
    }
    if (payload.iss !== teamDomain) {
      return { ok: false, status: 403, mode: "cf-access", error: "Invalid token issuer." };
    }
    const audList = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!audList.includes(expectedAud)) {
      return { ok: false, status: 403, mode: "cf-access", error: "Invalid token audience." };
    }

    let keys = await fetchJwks(teamDomain);
    let jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) {
      // Force refresh once in case Cloudflare rotated signing keys
      jwksCache.fetchedAt = 0;
      keys = await fetchJwks(teamDomain);
      jwk = keys.find((k) => k.kid === header.kid);
    }
    if (!jwk) {
      return { ok: false, status: 401, mode: "cf-access", error: "Signing key not found in JWKS." };
    }

    const cryptoKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );

    const signedData = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const signature = base64UrlToUint8Array(sigB64);
    const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cryptoKey, signature, signedData);
    if (!valid) {
      return { ok: false, status: 401, mode: "cf-access", error: "Invalid JWT signature." };
    }

    const email = (payload.email || "").toLowerCase();
    if (hosted) {
      return email && await env.KOFFERS_VAULT.get("member:" + email)
        ? { ok: true, email, mode: "cf-access" }
        : { ok: false, status: 403, mode: "not-member", error: "This address is not part of the beta." };
    }
    const allowlist = (env.ALLOWED_EMAILS || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    if (!email || !allowlist.includes(email)) {
      return { ok: false, status: 403, mode: "cf-access", error: "Authenticated user is not on ALLOWED_EMAILS list." };
    }

    return { ok: true, email, mode: "cf-access" };
  } catch (err) {
    return {
      ok: false,
      status: 401,
      mode: "cf-access",
      error: `JWT verification failed: ${err.message}`
    };
  }
}
