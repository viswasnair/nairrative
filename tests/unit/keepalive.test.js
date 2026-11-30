import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { safeEqual, isAuthorizedCron, pingRedis, pingSupabase } from '../../api/lib/keepalive.js'
import handler from '../../api/keepalive.js'

function makeReq(auth, method = 'GET') {
  return { method, headers: { get: (k) => (k === 'Authorization' ? auth : null) } }
}

function jsonRes(body, ok = true) {
  return { ok, json: async () => body }
}

// ── safeEqual ─────────────────────────────────────────────────────────────────

describe('safeEqual', () => {
  it('returns true for identical strings', () => {
    expect(safeEqual('abc', 'abc')).toBe(true)
  })
  it('returns false for different strings of equal length', () => {
    expect(safeEqual('abc', 'abd')).toBe(false)
  })
  it('returns false for different lengths', () => {
    expect(safeEqual('abc', 'abcd')).toBe(false)
  })
  it('returns false for non-strings', () => {
    expect(safeEqual(undefined, 'a')).toBe(false)
    expect(safeEqual('a', null)).toBe(false)
  })
})

// ── isAuthorizedCron ──────────────────────────────────────────────────────────

describe('isAuthorizedCron', () => {
  it('accepts the matching bearer secret', () => {
    expect(isAuthorizedCron(makeReq('Bearer s3cret'), 's3cret')).toBe(true)
  })
  it('rejects a wrong secret', () => {
    expect(isAuthorizedCron(makeReq('Bearer nope'), 's3cret')).toBe(false)
  })
  it('rejects a missing header', () => {
    expect(isAuthorizedCron(makeReq(null), 's3cret')).toBe(false)
  })
  it('fails closed when the secret is unset', () => {
    expect(isAuthorizedCron(makeReq('Bearer '), undefined)).toBe(false)
    expect(isAuthorizedCron(makeReq('Bearer '), '')).toBe(false)
  })
})

// ── pingRedis / pingSupabase ──────────────────────────────────────────────────

describe('pingRedis', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('returns true on PONG and sends the token', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonRes({ result: 'PONG' }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await pingRedis('https://r.example', 'tok')).toBe(true)
    expect(fetchMock).toHaveBeenCalledWith('https://r.example/ping', { headers: { Authorization: 'Bearer tok' } })
  })
  it('returns false on non-2xx', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonRes({}, false)))
    expect(await pingRedis('https://r.example', 'tok')).toBe(false)
  })
  it('returns false on unexpected payload', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonRes({ error: 'x' })))
    expect(await pingRedis('https://r.example', 'tok')).toBe(false)
  })
  it('returns false on network error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')))
    expect(await pingRedis('https://r.example', 'tok')).toBe(false)
  })
})

describe('pingSupabase', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('queries genres with the anon key and returns true on 2xx', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonRes([]))
    vi.stubGlobal('fetch', fetchMock)
    expect(await pingSupabase('https://s.example', 'anon')).toBe(true)
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toBe('https://s.example/rest/v1/genres?select=name&limit=1')
    expect(opts.headers.apikey).toBe('anon')
  })
  it('returns false on non-2xx', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonRes({}, false)))
    expect(await pingSupabase('https://s.example', 'anon')).toBe(false)
  })
  it('returns false on network error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')))
    expect(await pingSupabase('https://s.example', 'anon')).toBe(false)
  })
})

// ── handler ───────────────────────────────────────────────────────────────────

describe('keepalive handler', () => {
  beforeEach(() => {
    process.env.CRON_SECRET = 's3cret'
    process.env.UPSTASH_REDIS_REST_URL = 'https://r.example'
    process.env.UPSTASH_REDIS_REST_TOKEN = 'tok'
    process.env.VITE_SUPABASE_URL = 'https://s.example'
    process.env.VITE_SUPABASE_ANON_KEY = 'anon'
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    for (const k of ['CRON_SECRET', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY'])
      delete process.env[k]
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('rejects non-GET with 405', async () => {
    const res = await handler(makeReq('Bearer s3cret', 'POST'))
    expect(res.status).toBe(405)
  })

  it('rejects a bad secret with 401 without calling backends', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const res = await handler(makeReq('Bearer wrong'))
    expect(res.status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns 401 when CRON_SECRET is unset', async () => {
    delete process.env.CRON_SECRET
    const res = await handler(makeReq('Bearer '))
    expect(res.status).toBe(401)
  })

  it('returns 200 when both pings succeed', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) =>
      url.endsWith('/ping') ? jsonRes({ result: 'PONG' }) : jsonRes([])))
    const res = await handler(makeReq('Bearer s3cret'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ redis: true, supabase: true })
  })

  it('returns 503 and logs when a ping fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) =>
      url.endsWith('/ping') ? jsonRes({}, false) : jsonRes([])))
    const res = await handler(makeReq('Bearer s3cret'))
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ redis: false, supabase: true })
    expect(console.error).toHaveBeenCalled()
  })

  it('treats missing backend env vars as failures', async () => {
    delete process.env.UPSTASH_REDIS_REST_URL
    vi.stubGlobal('fetch', vi.fn(async () => jsonRes([])))
    const res = await handler(makeReq('Bearer s3cret'))
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ redis: false, supabase: true })
  })
})
