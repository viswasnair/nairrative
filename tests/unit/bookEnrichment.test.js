import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../src/lib/aiClient', () => ({
  callAI: vi.fn(),
  AI_MODELS: { fast: 'fast-model' },
}))

import { callAI } from '../../src/lib/aiClient'
import { buildEnrichmentPrompt, parseEnrichment, enrichBook } from '../../src/lib/bookEnrichment'

const reply = (text) => ({ content: [{ type: 'text', text }] })
const GOOD = { theme: ['power', 'ecology'], mood: 'epic', narrative_style: 'omniscient', setting_era: 'far future', archetype: 'Quest' }

describe('buildEnrichmentPrompt', () => {
  it('names the book and its authors', () => {
    const { system, messages } = buildEnrichmentPrompt('Dune', ['Frank Herbert'])
    expect(system).toContain('JSON object')
    expect(messages).toEqual([{ role: 'user', content: 'Analyze this book: "Dune" by Frank Herbert' }])
  })
  it('falls back to Unknown with no authors and strips control characters', () => {
    const { messages } = buildEnrichmentPrompt('Du\u0000ne', ['', '  '])
    expect(messages[0].content).toBe('Analyze this book: "Dune" by Unknown')
  })
})

describe('parseEnrichment', () => {
  it('parses a clean JSON object', () => {
    expect(parseEnrichment(reply(JSON.stringify(GOOD)))).toEqual(GOOD)
  })
  it('extracts the object from surrounding prose or code fences', () => {
    expect(parseEnrichment(reply('```json\n' + JSON.stringify(GOOD) + '\n```'))).toEqual(GOOD)
  })
  it('caps themes at four and drops non-strings', () => {
    const r = parseEnrichment(reply(JSON.stringify({ ...GOOD, theme: ['a', 1, 'b', 'c', 'd', 'e'] })))
    expect(r.theme).toEqual(['a', 'b', 'c', 'd'])
  })
  it('truncates long fields and nulls missing ones', () => {
    const r = parseEnrichment(reply(JSON.stringify({ theme: ['x'], mood: 'm'.repeat(200) })))
    expect(r.mood).toHaveLength(60)
    expect(r.archetype).toBeNull()
  })
  it('returns null for no JSON, invalid JSON, or no themes', () => {
    expect(parseEnrichment(reply('sorry'))).toBeNull()
    expect(parseEnrichment(reply('{not json}'))).toBeNull()
    expect(parseEnrichment(reply(JSON.stringify({ mood: 'x' })))).toBeNull()
    expect(parseEnrichment(undefined)).toBeNull()
  })
  it('reads the text block after a non-text block', () => {
    const data = { content: [{ type: 'server_tool_use' }, { type: 'text', text: JSON.stringify(GOOD) }] }
    expect(parseEnrichment(data)).toEqual(GOOD)
  })
})

describe('enrichBook', () => {
  beforeEach(() => vi.clearAllMocks())

  it('calls the fast model through callAI with the session and returns parsed fields', async () => {
    callAI.mockResolvedValue(reply(JSON.stringify(GOOD)))
    const session = { access_token: 't' }
    const r = await enrichBook({ title: 'Dune', authors: ['Frank Herbert'] }, session)
    expect(r).toEqual(GOOD)
    const [messages, opts, s] = callAI.mock.calls[0]
    expect(messages[0].content).toContain('Dune')
    expect(opts).toMatchObject({ model: 'fast-model', maxTokens: 300 })
    expect(s).toBe(session)
  })
  it('propagates callAI failures to the caller', async () => {
    callAI.mockRejectedValue(new Error('AI request failed: 500'))
    await expect(enrichBook({ title: 'x', authors: [] }, {})).rejects.toThrow('500')
  })
})
