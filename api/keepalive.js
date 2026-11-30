export const config = { runtime: "edge" };

import { isAuthorizedCron, pingRedis, pingSupabase } from "./lib/keepalive.js";

// Called once a day by Vercel Cron (see "crons" in vercel.json) to stop
// Upstash and Supabase from reclaiming idle free-tier resources.
export default async function handler(req) {
  if (req.method !== "GET")
    return new Response("Method not allowed", { status: 405 });

  if (!isAuthorizedCron(req, process.env.CRON_SECRET))
    return new Response("Unauthorized", { status: 401 });

  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  const supabaseUrl = process.env.VITE_SUPABASE_URL;
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY;

  const [redis, supabase] = await Promise.all([
    redisUrl && redisToken ? pingRedis(redisUrl, redisToken) : false,
    supabaseUrl && anonKey ? pingSupabase(supabaseUrl, anonKey) : false,
  ]);

  const ok = redis && supabase;
  if (!ok) console.error(JSON.stringify({ event: "keepalive_failed", redis, supabase }));

  return new Response(JSON.stringify({ redis, supabase }), {
    status: ok ? 200 : 503,
    headers: { "Content-Type": "application/json" },
  });
}
