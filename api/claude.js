export const config = { runtime: "edge" };

import { corsHeaders, checkOrigin, checkRateLimit, verifyJWT } from "./lib/apiUtils.js";
import { PROVIDERS, resolveProvider } from "./lib/providers.js";
import { sanitizeRequestBody, MAX_BODY_CHARS } from "./lib/requestPolicy.js";

function securityLog(event, req, extra = {}) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim()
    || req.headers.get("x-real-ip")
    || "unknown";
  console.warn(JSON.stringify({ event, ip, t: new Date().toISOString(), ...extra }));
}

export default async function handler(req) {
  if (req.method === "OPTIONS")
    return new Response(null, { status: 204, headers: corsHeaders(req) });

  if (req.method !== "POST")
    return new Response("Method not allowed", { status: 405 });

  const supabaseUrl = process.env.VITE_SUPABASE_URL;
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!supabaseUrl) return new Response("Server misconfigured", { status: 500 });
  if (!redisUrl || !redisToken) return new Response("Server misconfigured", { status: 500 });

  const cors = corsHeaders(req);

  const originCheck = checkOrigin(req);
  if (!originCheck.ok) {
    securityLog("cors_rejected", req, { origin: originCheck.origin });
    return new Response("Forbidden", { status: 403, headers: cors });
  }

  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
  if (!token) {
    securityLog("missing_token", req);
    return new Response("Unauthorized", { status: 401, headers: cors });
  }

  const { ok, sub } = await verifyJWT(token, supabaseUrl);
  if (!ok) {
    securityLog("invalid_jwt", req);
    return new Response("Unauthorized", { status: 401, headers: cors });
  }

  if (!await checkRateLimit(sub, redisUrl, redisToken)) {
    securityLog("rate_limit_exceeded", req, { sub });
    return new Response("Too Many Requests", { status: 429, headers: cors });
  }

  const raw = await req.text();
  if (raw.length > MAX_BODY_CHARS)
    return new Response("Request too large", { status: 413, headers: cors });

  let parsed;
  try { parsed = JSON.parse(raw); }
  catch { return new Response("Invalid JSON", { status: 400, headers: cors }); }

  const policy = sanitizeRequestBody(parsed);
  if (!policy.ok) return new Response(`Invalid request: ${policy.error}`, { status: 400, headers: cors });
  const body = policy.body;

  const providerKey = resolveProvider(body.model);
  const provider = PROVIDERS[providerKey];
  const apiKey = process.env[provider.apiKeyEnv];
  if (!apiKey) return new Response("AI service temporarily unavailable", { status: 500, headers: cors });

  try {
    const providerBody = provider.buildRequest(body);
    const upstream = await fetch(provider.apiUrl, {
      method: "POST",
      headers: provider.requestHeaders(apiKey),
      body: JSON.stringify(providerBody),
    });
    const data = await upstream.json();
    if (!upstream.ok) {
      // Log the provider's error server-side only; the client gets a generic body.
      console.error("llm upstream error:", upstream.status, JSON.stringify(data?.error ?? data));
      return new Response(JSON.stringify({ error: { type: "upstream_error" } }), {
        status: upstream.status,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }
    const normalized = provider.normalizeResponse(data);
    return new Response(JSON.stringify(normalized), {
      status: upstream.status,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("llm proxy error:", err);
    return new Response("AI service temporarily unavailable", {
      status: 500,
      headers: cors,
    });
  }
}
