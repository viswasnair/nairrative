// ── Book enrichment ───────────────────────────────────────────────────────────
// Fills a book's literary metadata (themes, mood, narrative style, setting era,
// archetype) with one small AI call. Runs from the add-book flow behind the
// signed-in AI proxy; replaces the old public `enrich-books` edge function.

import { callAI, AI_MODELS } from "./aiClient";
import { sanitizeShortInput } from "./textUtils";

const SYSTEM = `You are a literary analyst. For the book given, return ONE JSON object with:
- theme: array of 2-4 core themes (e.g. ["identity", "power", "survival"])
- mood: single word or short phrase (e.g. "melancholic", "tense", "whimsical")
- narrative_style: single phrase (e.g. "unreliable narrator", "omniscient third-person", "epistolary", "stream of consciousness", "linear")
- setting_era: single phrase for the time period of the story's setting (e.g. "Victorian England", "Cold War", "contemporary", "dystopian future", "medieval")
- archetype: single phrase for the dominant narrative archetype (e.g. "Hero's Journey", "Rebirth", "Rags to Riches", "Tragedy", "Quest", "Comedy", "Overcoming the Monster", "Voyage and Return")

Return ONLY the JSON object, no markdown, no commentary.`;

const MAX_THEMES = 4;
const MAX_FIELD = 60;

/** @param {unknown} v */
const shortOrNull = (v) => (typeof v === "string" && v.trim() ? sanitizeShortInput(v, MAX_FIELD) || null : null);

/**
 * @param {string} title
 * @param {string[]} authors
 * @returns {{ system: string, messages: Array<{ role: string, content: string }> }}
 */
export function buildEnrichmentPrompt(title, authors) {
  const by = authors.map(a => sanitizeShortInput(a)).filter(Boolean).join(", ") || "Unknown";
  return {
    system: SYSTEM,
    messages: [{ role: "user", content: `Analyze this book: "${sanitizeShortInput(title, 200)}" by ${by}` }],
  };
}

/**
 * Extracts and sanitizes enrichment fields from an AI response.
 * Returns null when the response has no usable JSON object or no themes.
 * @param {any} data  Anthropic-shaped response ({ content: [{ text }] })
 * @returns {{ theme: string[], mood: string|null, narrative_style: string|null, setting_era: string|null, archetype: string|null } | null}
 */
export function parseEnrichment(data) {
  const text = data?.content?.find?.(c => c?.type === "text" || typeof c?.text === "string")?.text || "";
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  let r;
  try { r = JSON.parse(match[0]); } catch { return null; }
  if (!r || typeof r !== "object") return null;
  const theme = (Array.isArray(r.theme) ? r.theme : [])
    .map(shortOrNull).filter(Boolean).slice(0, MAX_THEMES);
  if (!theme.length) return null;
  return {
    theme,
    mood: shortOrNull(r.mood),
    narrative_style: shortOrNull(r.narrative_style),
    setting_era: shortOrNull(r.setting_era),
    archetype: shortOrNull(r.archetype),
  };
}

/**
 * Asks the fast model for a book's literary metadata.
 * @param {{ title: string, authors: string[] }} book
 * @param {object} session
 * @param {AbortSignal} [signal]
 * @returns {Promise<ReturnType<typeof parseEnrichment>>}
 */
export async function enrichBook({ title, authors }, session, signal) {
  const { system, messages } = buildEnrichmentPrompt(title, authors);
  const data = await callAI(messages, { model: AI_MODELS.fast, maxTokens: 300, system, signal }, session);
  return parseEnrichment(data);
}
