// Keep-alive pings for free-tier backends that are reclaimed when idle:
// Upstash deletes free Redis databases after 14 days of inactivity, and
// Supabase pauses free projects after ~7 days. A daily Vercel Cron call
// to /api/keepalive runs one cheap command against each.
// Edge-runtime safe (no Node.js APIs).

/**
 * Constant-time string comparison, so the cron secret can't be guessed byte by byte.
 * @param {string} a
 * @param {string} b
 */
export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Vercel Cron sends `Authorization: Bearer ${CRON_SECRET}`. Fails closed when the
 * secret is unset, so the endpoint is never open to anonymous callers.
 * @param {{ headers: { get(name: string): string | null } }} req
 * @param {string | undefined} secret
 */
export function isAuthorizedCron(req, secret) {
  if (!secret) return false;
  return safeEqual(req.headers.get("Authorization") || "", `Bearer ${secret}`);
}

/**
 * @param {string} redisUrl
 * @param {string} redisToken
 * @returns {Promise<boolean>}
 */
export async function pingRedis(redisUrl, redisToken) {
  try {
    const res = await fetch(`${redisUrl}/ping`, {
      headers: { Authorization: `Bearer ${redisToken}` },
    });
    if (!res.ok) return false;
    const data = await res.json();
    return data?.result === "PONG";
  } catch { return false; }
}

/**
 * Runs a one-row read on the public `genres` table — a real database query,
 * which is what counts as activity for Supabase's inactivity pause.
 * @param {string} supabaseUrl
 * @param {string} anonKey
 * @returns {Promise<boolean>}
 */
export async function pingSupabase(supabaseUrl, anonKey) {
  try {
    const res = await fetch(`${supabaseUrl}/rest/v1/genres?select=name&limit=1`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
    });
    return res.ok;
  } catch { return false; }
}
