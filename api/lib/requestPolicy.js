// ── AI proxy request policy ──────────────────────────────────────────────────
// Builds the body forwarded to the LLM provider from an allowlist of fields,
// so an authenticated caller can't attach arbitrary parameters, tools or
// oversized payloads. Edge-runtime safe (no Node.js APIs).

import { isAllowedModel } from "./providers.js";

export const MAX_TOKENS_HARD_LIMIT = 2000;
export const DEFAULT_MAX_TOKENS = 1000;
/** Raw request body cap. Real prompts are aggregated summaries well under this. */
export const MAX_BODY_CHARS = 256 * 1024;
export const MAX_MESSAGES = 100;
export const WEB_SEARCH_TOOL_TYPE = "web_search_20250305";
export const WEB_SEARCH_MAX_USES = 2;

const ROLES = new Set(["user", "assistant"]);

/**
 * @param {unknown} tools
 * @returns {{ ok: true, tools?: object[] } | { ok: false, error: string }}
 */
function sanitizeTools(tools) {
  if (tools === undefined) return { ok: true };
  if (!Array.isArray(tools) || tools.length === 0 || tools.length > 1)
    return { ok: false, error: "tools must contain exactly one web_search tool" };
  const [t] = tools;
  if (!t || typeof t !== "object" || t.type !== WEB_SEARCH_TOOL_TYPE || t.name !== "web_search")
    return { ok: false, error: "only the web_search tool is allowed" };
  const requested = Number.isInteger(t.max_uses) && t.max_uses > 0 ? t.max_uses : WEB_SEARCH_MAX_USES;
  return {
    ok: true,
    tools: [{ type: WEB_SEARCH_TOOL_TYPE, name: "web_search", max_uses: Math.min(requested, WEB_SEARCH_MAX_USES) }],
  };
}

/**
 * Validates a parsed request body and returns the exact body to forward.
 * Unknown top-level fields are dropped; max_tokens is capped; tools are limited
 * to a single web_search tool with at most WEB_SEARCH_MAX_USES searches.
 * @param {any} body
 * @returns {{ ok: true, body: object } | { ok: false, error: string }}
 */
export function sanitizeRequestBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body))
    return { ok: false, error: "body must be a JSON object" };

  const { model, messages, max_tokens, system, tools } = body;

  if (typeof model !== "string") return { ok: false, error: "model must be a string" };
  if (!isAllowedModel(model)) return { ok: false, error: "Model not allowed" };

  if (!Array.isArray(messages) || messages.length === 0)
    return { ok: false, error: "messages must be a non-empty array" };
  if (messages.length > MAX_MESSAGES)
    return { ok: false, error: `messages may contain at most ${MAX_MESSAGES} entries` };
  if (!messages.every(m => m && ROLES.has(m.role) && (typeof m.content === "string" || Array.isArray(m.content))))
    return { ok: false, error: "each message must have role user|assistant and string or array content" };

  if (max_tokens !== undefined && (!Number.isInteger(max_tokens) || max_tokens <= 0))
    return { ok: false, error: "max_tokens must be a positive integer" };

  if (system !== undefined && typeof system !== "string")
    return { ok: false, error: "system must be a string" };

  const t = sanitizeTools(tools);
  if (!t.ok) return t;

  /** @type {Record<string, unknown>} */
  const out = {
    model,
    max_tokens: Math.min(max_tokens ?? DEFAULT_MAX_TOKENS, MAX_TOKENS_HARD_LIMIT),
    messages: messages.map(m => ({ role: m.role, content: m.content })),
  };
  if (system !== undefined) out.system = system;
  if (t.tools) out.tools = t.tools;
  return { ok: true, body: out };
}
