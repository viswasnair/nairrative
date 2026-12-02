import { describe, it, expect } from 'vitest'
import {
  sanitizeRequestBody, MAX_TOKENS_HARD_LIMIT, DEFAULT_MAX_TOKENS, MAX_MESSAGES,
  WEB_SEARCH_TOOL_TYPE, WEB_SEARCH_MAX_USES,
} from '../../api/lib/requestPolicy.js'

const base = () => ({
  model: 'claude-haiku-4-5-20251001',
  max_tokens: 100,
  messages: [{ role: 'user', content: 'Hi' }],
})

describe('sanitizeRequestBody', () => {
  it('passes a normal request through unchanged', () => {
    const r = sanitizeRequestBody({ ...base(), system: 'be brief' })
    expect(r).toEqual({ ok: true, body: { ...base(), system: 'be brief' } })
  })

  it('drops unknown top-level fields', () => {
    const r = sanitizeRequestBody({ ...base(), stream: true, metadata: { x: 1 }, temperature: 2, mcp_servers: [] })
    expect(r.ok).toBe(true)
    expect(Object.keys(r.body).sort()).toEqual(['max_tokens', 'messages', 'model'])
  })

  it('drops unknown fields inside messages', () => {
    const r = sanitizeRequestBody({ ...base(), messages: [{ role: 'user', content: 'Hi', cache_control: {} }] })
    expect(r.body.messages).toEqual([{ role: 'user', content: 'Hi' }])
  })

  it('caps max_tokens at the hard limit', () => {
    expect(sanitizeRequestBody({ ...base(), max_tokens: 99999 }).body.max_tokens).toBe(MAX_TOKENS_HARD_LIMIT)
  })

  it('defaults max_tokens when absent', () => {
    const { max_tokens: _m, ...noMax } = base()
    expect(sanitizeRequestBody(noMax).body.max_tokens).toBe(DEFAULT_MAX_TOKENS)
  })

  it.each([['string', '100'], ['negative', -1], ['float', 1.5], ['zero', 0]])('rejects max_tokens that is %s', (_label, v) => {
    expect(sanitizeRequestBody({ ...base(), max_tokens: v }).ok).toBe(false)
  })

  it('requires a model string', () => {
    const { model: _m, ...noModel } = base()
    expect(sanitizeRequestBody(noModel).ok).toBe(false)
    expect(sanitizeRequestBody({ ...base(), model: 42 }).ok).toBe(false)
  })

  it('rejects models outside the allowlist', () => {
    expect(sanitizeRequestBody({ ...base(), model: 'claude-made-up' })).toEqual({ ok: false, error: 'Model not allowed' })
  })

  it('rejects missing, empty or oversized message lists', () => {
    expect(sanitizeRequestBody({ ...base(), messages: undefined }).ok).toBe(false)
    expect(sanitizeRequestBody({ ...base(), messages: [] }).ok).toBe(false)
    const many = Array.from({ length: MAX_MESSAGES + 1 }, () => ({ role: 'user', content: 'x' }))
    expect(sanitizeRequestBody({ ...base(), messages: many }).ok).toBe(false)
  })

  it('rejects roles other than user/assistant', () => {
    expect(sanitizeRequestBody({ ...base(), messages: [{ role: 'system', content: 'x' }] }).ok).toBe(false)
  })

  it('rejects non-string system prompts', () => {
    expect(sanitizeRequestBody({ ...base(), system: [{ type: 'text', text: 'x' }] }).ok).toBe(false)
  })

  it('rejects non-object bodies', () => {
    expect(sanitizeRequestBody(null).ok).toBe(false)
    expect(sanitizeRequestBody([]).ok).toBe(false)
    expect(sanitizeRequestBody('x').ok).toBe(false)
  })

  describe('tools', () => {
    const ws = (extra = {}) => ({ type: WEB_SEARCH_TOOL_TYPE, name: 'web_search', ...extra })

    it('allows the app\'s web_search tool as sent by useRecs', () => {
      const r = sanitizeRequestBody({ ...base(), tools: [ws({ max_uses: 2 })] })
      expect(r.body.tools).toEqual([ws({ max_uses: 2 })])
    })

    it('clamps max_uses to the limit', () => {
      const r = sanitizeRequestBody({ ...base(), tools: [ws({ max_uses: 500 })] })
      expect(r.body.tools[0].max_uses).toBe(WEB_SEARCH_MAX_USES)
    })

    it('applies the limit when max_uses is omitted', () => {
      expect(sanitizeRequestBody({ ...base(), tools: [ws()] }).body.tools[0].max_uses).toBe(WEB_SEARCH_MAX_USES)
    })

    it('strips extra fields on the tool', () => {
      const r = sanitizeRequestBody({ ...base(), tools: [ws({ allowed_domains: ['x.com'], user_location: {} })] })
      expect(Object.keys(r.body.tools[0]).sort()).toEqual(['max_uses', 'name', 'type'])
    })

    it('rejects any other tool', () => {
      expect(sanitizeRequestBody({ ...base(), tools: [{ type: 'code_execution_20250522', name: 'code_execution' }] }).ok).toBe(false)
      expect(sanitizeRequestBody({ ...base(), tools: [{ name: 'custom', input_schema: {} }] }).ok).toBe(false)
    })

    it('rejects more than one tool or an empty list', () => {
      expect(sanitizeRequestBody({ ...base(), tools: [ws(), ws()] }).ok).toBe(false)
      expect(sanitizeRequestBody({ ...base(), tools: [] }).ok).toBe(false)
    })
  })
})
