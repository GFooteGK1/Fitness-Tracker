import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { encryptTokens, decryptTokens } from '@/app/lib/whoop/encryption'
import { createServerClient } from '@/app/lib/auth/supabase-server'
import { getOwnerCronAccessToken, getValidAccessToken, initializeConnection } from '@/app/lib/whoop/token-service'

vi.mock('@/app/lib/auth/supabase-server', () => ({ createServerClient: vi.fn() }))
vi.mock('@/app/lib/whoop/timing-owner', () => ({ isWhoopTimingOwner: (id: string) => id === 'owner' }))
vi.hoisted(() => {
  vi.stubEnv('WHOOP_API_HOSTNAME', 'https://whoop.invalid')
  vi.stubEnv('WHOOP_CLIENT_ID', 'client')
  vi.stubEnv('WHOOP_CLIENT_SECRET', 'synthetic')
})

const owner = 'owner'
const now = Date.parse('2026-12-31T14:00:00Z')
const hours = (count: number) => new Date(now + count * 3_600_000).toISOString()

// Real supabase-js request building, real application encryption, simulated
// PostgREST conditional writes and a single-use provider. No network or secrets.
function fixture() {
  const initial = encryptTokens('access-0', 'refresh-0')
  const row = {
    id: 'original', user_id: owner, scope: 'read:recovery offline',
    access_token_encrypted: initial.accessTokenEncrypted,
    refresh_token_encrypted: initial.refreshTokenEncrypted,
    updated_at: hours(-2), expires_at: hours(-1),
  }
  const state = { row, writes: 0, exchanges: 0, outage: false, disconnected: false,
    fail: 'none' as 'none' | 'lost-ack' | 'outage' | 'disconnect' | 'reconnect' }
  const dbFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    expect(url.pathname).toBe('/rest/v1/whoop_tokens')
    expect(url.searchParams.get('user_id')).toBe('eq.owner')
    expect(url.href).not.toContain('eq.' + initial.refreshTokenEncrypted)
    if (state.outage) {
      state.outage = false
      if (state.fail === 'disconnect') state.disconnected = true
      if (state.fail === 'reconnect') Object.assign(row, { updated_at: hours(1), expires_at: hours(2) })
      return Response.json({ message: 'store offline' }, { status: 400 })
    }
    if (init?.method === 'GET') return Response.json(state.disconnected ? null : row)
    expect(init?.method).toBe('PATCH')
    const values = JSON.parse(String(init?.body))
    const claim = !values.refresh_token_encrypted
    const matches = !state.disconnected && (['updated_at', 'expires_at', 'id'] as const)
      .every(key => url.searchParams.get(key) === 'eq.' + row[key])
    expect(new Headers(init?.headers).get('accept')).toBe('application/vnd.pgrst.object+json')
    if (!matches) return Response.json({code: 'PGRST116', details: 'The result contains 0 rows'}, { status: 406 })
    if (!claim && ++state.writes === 1 && ['outage', 'disconnect', 'reconnect'].includes(state.fail)) {
      state.outage = true
      return Response.json({ message: 'write failed' }, { status: 400 })
    }
    Object.assign(row, values)
    if (!claim && state.fail === 'lost-ack') return Response.json({}, { status: 400 })
    return Response.json(claim ? row : { user_id: owner })
  }
  const client = () => createClient('https://db.invalid', 'synthetic', {
    global: { fetch: dbFetch }, auth: { persistSession: false, autoRefreshToken: false },
  })
  vi.mocked(createServerClient).mockResolvedValue(client() as never)
  const exchange = vi.fn(async (input: string, init: RequestInit) => {
    expect(input).toBe('https://whoop.invalid/oauth/oauth2/token')
    expect(init.method).toBe('POST')
    expect(init.redirect).toBe('error')
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({
      scope: 'offline', grant_type: 'refresh_token', refresh_token: 'refresh-' + state.exchanges,
      client_id: 'client', client_secret: 'synthetic',
    })
    const version = ++state.exchanges
    return Response.json({ access_token: 'access-' + version, refresh_token: 'refresh-' + version,
      scope: row.scope, expires_in: 3600 })
  })
  vi.stubGlobal('fetch', exchange)
  return { state, client, exchange }
}

beforeEach(() => {
  vi.stubEnv('WHOOP_ENCRYPTION_KEY', 'ab'.repeat(32))
  vi.useFakeTimers()
  vi.setSystemTime(now)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('WHOOP grant rotation', () => {
  it('recovers expired access, saves encrypted credentials and uses the rotated refresh on the next expiry', async () => {
    const { state, client } = fixture()
    expect(await getValidAccessToken(owner)).toBe('access-1')
    expect(await getOwnerCronAccessToken(owner, client())).toBe('access-1')
    expect(state.exchanges).toBe(1)
    vi.setSystemTime(Date.parse(hours(1)))
    expect(await getOwnerCronAccessToken(owner, client())).toBe('access-2')
    expect(await initializeConnection(owner)).toBe(true)
    expect(state.exchanges).toBe(2)
    const row = state.row
    expect(JSON.stringify(row)).not.toContain('refresh-2')
    expect(decryptTokens(row.access_token_encrypted, row.refresh_token_encrypted))
      .toEqual({ accessToken: 'access-2', refreshToken: 'refresh-2' })
  })

  it('shares a slow rotation between simultaneous session and independent owner requests', async () => {
    const { state, client, exchange } = fixture()
    const original = exchange.getMockImplementation()!
    exchange.mockImplementationOnce(async (...args) => {
      await new Promise(resolve => setTimeout(resolve, 5100))
      return original(...args)
    })
    const requests = Promise.all([getValidAccessToken(owner), getOwnerCronAccessToken(owner, client())])
    await vi.advanceTimersByTimeAsync(1_000)
    const late = getOwnerCronAccessToken(owner, client())
    await vi.advanceTimersByTimeAsync(9_000)
    expect(await requests).toEqual(['access-1', 'access-1'])
    expect(await late).toBe('access-1')
    expect(exchange).toHaveBeenCalledOnce()
    expect(state.writes).toBe(1)
  })

  it.each(['lost-ack', 'outage'] as const)('recovers from %s without reusing a spent token', async fail => {
    const { state, client, exchange } = fixture()
    state.fail = fail
    expect(await getOwnerCronAccessToken(owner, client())).toBe('access-1')
    expect(state.writes).toBe(fail === 'lost-ack' ? 1 : 2)
    expect(exchange).toHaveBeenCalledOnce()
  })

  it.each(['disconnect', 'reconnect'] as const)('respects %s during temporary storage failure', async fail => {
    const { state, client, exchange } = fixture()
    state.fail = fail
    const old = state.row.refresh_token_encrypted
    await expect(getOwnerCronAccessToken(owner, client())).rejects.toThrow()
    expect(state.row.refresh_token_encrypted).toBe(old)
    expect(state.writes).toBe(1)
    expect(exchange).toHaveBeenCalledOnce()
  })

  it('sanitizes provider errors and permits a later attempt after the claim expires', async () => {
    const { state, client, exchange } = fixture()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    exchange.mockResolvedValueOnce(Response.json({error: 'invalid_request', error_description: 'secret response'}, {status: 400}))
    await expect(getOwnerCronAccessToken(owner, client())).rejects.toThrow('Failed to refresh WHOOP access token')
    expect(warn).toHaveBeenCalledWith('[WHOOP] Renewal rejected', 400, 'invalid_request')
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret response')
    expect(state.writes).toBe(0)
    vi.setSystemTime(now + 31_000)
    expect(await getValidAccessToken(owner)).toBe('access-1')
  })
})
