// ── API edge function utilities ───────────────────────────────────────────
// Extracted here so they can be unit-tested independently of the handler.

export const PRODUCTION_ORIGIN = "https://nairrative.vercel.app";

/**
 * An Origin is allowed if it is production, the ALLOWED_ORIGIN override, or the
 * request's own host (same-origin, e.g. a Vercel preview calling its own /api).
 * A browser can't forge Origin or Host on a cross-site request, so a page on
 * another site never passes. Deliberately no wildcard for preview URLs:
 * Vercel team slugs are first-come, so a suffix pattern could match a stranger's team.
 * @param {{ headers: { get(name: string): string | null } }} req
 * @param {string} origin
 */
export function isAllowedOrigin(req, origin) {
  if (!origin) return false;
  const allowed = process.env.ALLOWED_ORIGIN || PRODUCTION_ORIGIN;
  if (origin === allowed || origin === PRODUCTION_ORIGIN) return true;
  const host = req.headers.get("Host");
  return !!host && origin === `https://${host}`;
}

export function corsHeaders(req) {
  const origin = req.headers.get("Origin") || "";
  return {
    "Access-Control-Allow-Origin": isAllowedOrigin(req, origin) ? origin : "",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Vary": "Origin",
  };
}

// Returns { ok: true } when origin is allowed or absent (non-browser client),
// { ok: false, origin } when a browser request comes from another site.
export function checkOrigin(req) {
  const origin = req.headers.get("Origin") || "";
  if (!origin) return { ok: true };
  return isAllowedOrigin(req, origin) ? { ok: true } : { ok: false, origin };
}

/**
 * Supabase user access tokens carry iss=<project>/auth/v1, aud and role
 * "authenticated", and an exp. Requiring all four rejects anon/service tokens,
 * tokens from other issuers, and tokens that never expire.
 * @param {Record<string, unknown>} payload
 * @param {string} supabaseUrl
 */
export function hasValidClaims(payload, supabaseUrl) {
  if (!payload || typeof payload !== "object") return false;
  if (typeof payload.exp !== "number" || payload.exp < Date.now() / 1000) return false;
  if (typeof payload.sub !== "string" || !payload.sub) return false;
  if (payload.role !== "authenticated") return false;
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes("authenticated")) return false;
  return payload.iss === `${supabaseUrl.replace(/\/+$/, "")}/auth/v1`;
}

const RATE_LIMIT = 30;
const RATE_WINDOW_S = 60;

// Returns true (allow) or false (block). Fails closed if Redis is unreachable.
export async function checkRateLimit(sub, redisUrl, redisToken) {
  try {
    const key = `rl:${sub}`;
    const res = await fetch(`${redisUrl}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${redisToken}`, "Content-Type": "application/json" },
      body: JSON.stringify([["INCR", key], ["EXPIRE", key, RATE_WINDOW_S]]),
    });
    if (!res.ok) return false;
    const data = await res.json();
    const count = data[0]?.result;
    return typeof count === "number" && count <= RATE_LIMIT;
  } catch { return false; }
}

export function b64url(s) {
  return atob(s.replace(/-/g, "+").replace(/_/g, "/"));
}

// Returns { ok: true, sub } on success, { ok: false } on failure
export async function verifyJWT(token, supabaseUrl) {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return { ok: false };

    const header = JSON.parse(b64url(parts[0]));
    const payload = JSON.parse(b64url(parts[1]));

    if (!hasValidClaims(payload, supabaseUrl)) return { ok: false };

    const jwksRes = await fetch(`${supabaseUrl}/auth/v1/.well-known/jwks.json`);
    if (!jwksRes.ok) return { ok: false };
    const { keys } = await jwksRes.json();

    const jwk = header.kid ? keys.find(k => k.kid === header.kid) : keys[0];
    if (!jwk) return { ok: false };

    // Reject tokens where header.alg doesn't match the key type — prevents algorithm confusion attacks.
    const algFamilies = { RSA: "RS", EC: "ES", oct: "HS" };
    const expectedFamily = algFamilies[jwk.kty];
    if (!expectedFamily || typeof header.alg !== "string" || !header.alg.startsWith(expectedFamily))
      return { ok: false };

    const enc = new TextEncoder();
    const sig = Uint8Array.from(b64url(parts[2]), c => c.charCodeAt(0));
    const data = enc.encode(`${parts[0]}.${parts[1]}`);

    let algorithm;
    if (jwk.kty === "RSA") algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
    else if (jwk.kty === "EC") algorithm = { name: "ECDSA", namedCurve: jwk.crv || "P-256", hash: "SHA-256" };
    else if (jwk.kty === "oct") algorithm = { name: "HMAC", hash: "SHA-256" };
    else return { ok: false };

    const key = await crypto.subtle.importKey("jwk", jwk, algorithm, false, ["verify"]);
    const valid = await crypto.subtle.verify(algorithm, key, sig, data);
    return valid ? { ok: true, sub: payload.sub } : { ok: false };
  } catch { return { ok: false }; }
}
