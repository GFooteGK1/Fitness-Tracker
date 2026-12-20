import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHmac, generateKeyPairSync, randomBytes, randomUUID, sign, timingSafeEqual } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js'
import { authorizeCoachingBearer, coachingOAuthConfig, type CoachingOAuthConfig } from '../../app/lib/auth/coaching-oauth'
import { handleCoachingMcp } from '../../app/lib/coach/coaching-mcp-http'
import { decideCoachingConsent, readCoachingConsent, coachingConsentRedirect, coachingConsentSuccessRedirect } from '../../app/lib/auth/coaching-consent'
import { contextClient, contextRows } from '../fixtures/coaching-context'

import * as supabaseServer from '../../app/lib/auth/supabase-server'
import { GET as getWorkoutOutcomes } from '../../app/api/ops/workout-save-outcomes/route'
import { workoutOutcomeFixture, workoutJournalClient } from '../database/workout-outcome-fixture'
import { mcpOwnerClient } from '../database/mcp-activity-fixture'

const owner = '10000000-0000-4000-8000-000000000001', other = '10000000-0000-4000-8000-000000000002'
const clientId = '20000000-0000-4000-8000-000000000001', authorizationId = 'abcdefghijklmnopqrstuvwxyz234567'
const config: CoachingOAuthConfig = { origin: 'https://socius.synthetic.invalid', supabaseUrl: 'https://auth.synthetic.invalid',
  issuer: 'https://auth.synthetic.invalid/auth/v1', resource: 'https://socius.synthetic.invalid/api/mcp',
  clientId, publicKey: 'sb_publishable_synthetic', redirectUri: 'https://chatgpt.com/connector/oauth/synthetic-callback',
  resourceMetadataUrl: 'https://socius.synthetic.invalid/.well-known/oauth-protected-resource/api/mcp' }
let keys: ReturnType<typeof generateKeyPairSync>
let publicJwk: Record<string, unknown>
const hmacSecret = randomBytes(32) // Ephemeral synthetic Auth-server secret, never a project credential.
beforeAll(() => {
  // Ephemeral test-only signing material; never stored or valid at a live issuer.
  keys = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  publicJwk = { ...keys.publicKey.export({ format: 'jwk' }), kid: 'synthetic-key', alg: 'ES256', use: 'sig' }
})
function token(patch: Record<string, unknown> = {}) {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const message = `${encode({ alg: 'ES256', kid: 'synthetic-key', typ: 'JWT' })}.${encode({ iss: config.issuer,
    aud: config.resource, sub: owner, client_id: clientId, role: 'authenticated', scope: 'email', exp: Math.floor(Date.now() / 1000) + 600,
    iat: Math.floor(Date.now() / 1000), session_id: '30000000-0000-4000-8000-000000000001', ...patch })}`
  return `${message}.${sign('sha256', Buffer.from(message), { key: keys.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
}
function hmacToken(patch: Record<string, unknown> = {}, secret = hmacSecret) {
  const payload = token(patch).split('.')[1]
  const message = `${Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')}.${payload}`
  return `${message}.${createHmac('sha256', secret).update(message).digest('base64url')}`
}
function provider(legacyHmac = false) {
  const rows = contextRows()
  for (const records of Object.values(rows)) for (const row of records) row.user_id = owner
  const query = contextClient(rows)
  const state = { active: true, user: owner, unavailable: false }
  const calls: string[] = []
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    if (url.origin !== config.supabaseUrl) throw new Error('External network blocked')
    calls.push(url.pathname)
    if (url.pathname.endsWith('/.well-known/jwks.json')) return Response.json({ keys: legacyHmac ? [] : [publicJwk] })
    // Reproduce the live provider restriction, rather than mocking an endpoint
    // that OAuth client access tokens are not authorized to call.
    if (url.pathname.endsWith('/user/oauth/grants')) return Response.json({ msg: 'OAuth client access tokens are not allowed to access this endpoint' }, { status: 403 })
    if (url.pathname.endsWith('/oauth/userinfo')) return state.unavailable ? new Response(null, { status: 503 })
      : state.active ? Response.json({ sub: state.user }) : new Response(null, { status: 403 })
    if (url.pathname.endsWith('/user')) {
      if (legacyHmac) {
        // Real SDK getClaims delegates HS256 verification to Auth getUser. This
        // synthetic Auth endpoint independently verifies HMAC instead of blindly
        // returning a user for any decoded token. No project secret is needed.
        const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
        const jwt = headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
        try {
          const [header, payload, signature] = jwt.split('.')
          const actual = Buffer.from(signature, 'base64url')
          const expected = createHmac('sha256', hmacSecret).update(`${header}.${payload}`).digest()
          const claims = JSON.parse(Buffer.from(payload, 'base64url').toString())
          if (JSON.parse(Buffer.from(header, 'base64url').toString()).alg !== 'HS256'
            || actual.length !== expected.length || !timingSafeEqual(actual, expected) || claims.exp <= Date.now() / 1000) throw new Error('Invalid synthetic JWT')
        } catch { return Response.json({ msg: 'Invalid JWT' }, { status: 401 }) }
      }
      return Response.json({ id: state.user, email: 'synthetic@example.invalid', role: 'authenticated', aud: 'authenticated' })
    }
    throw new Error('Unexpected provider route')
  }
  const makeClient = (jwt: string) => {
    const db = createClient(config.supabaseUrl, config.publicKey, { global: { fetch: fakeFetch, headers: { Authorization: `Bearer ${jwt}` } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
    Object.defineProperty(db, 'from', { value: query.db.from, configurable: true, writable: true })
    return db
  }
  return { state, calls, query, dependencies: { client: makeClient, fetch: fakeFetch } }
}
const request = (jwt: string) => new Request(config.resource, { headers: { Authorization: `Bearer ${jwt}` } })

describe('owner OAuth bearer verification with real SDK JWT signatures and synthetic provider', () => {
  it('verifies signature, issuer, resource audience, client, owner and live session', async () => {
    const fixture = provider()
    const result = await authorizeCoachingBearer(request(token()), config, fixture.dependencies)
    expect(result.principal).toMatchObject({ subject: owner, clientId, resource: config.resource, role: 'authenticated' })
    expect(fixture.calls).toContain('/auth/v1/oauth/userinfo')
    expect(fixture.calls).not.toContain('/auth/v1/user/oauth/grants')
    expect(fixture.query.db.from).not.toHaveBeenCalled()
  })
  it.each([
    { iss: 'https://wrong.synthetic.invalid' }, { aud: 'authenticated' }, { aud: ['another-resource'] },
    { client_id: other }, { role: 'service_role' }, { role: 'anon' }, { is_anonymous: true },
    { exp: 1 }, { sub: 'not-an-owner-uuid' }, { nbf: 9999999999 }, { iat: 9999999999 },
    { scope: undefined }, { scope: 'openid email' }, { scope: 'profile' },
    { session_id: undefined }, { session_id: null }, { session_id: 123 }, { session_id: 'invalid' }, { session_id: '00000000-0000-0000-0000-000000000000' },
  ])('rejects signed but unauthorized claims %j before domain reads', async patch => {
    const fixture = provider()
    await expect(authorizeCoachingBearer(request(token(patch)), config, fixture.dependencies)).rejects.toMatchObject({ status: 401 })
    expect(fixture.query.db.from).not.toHaveBeenCalled()
  })
  it('rejects tampered signature and malformed input instead of decoding claims as authorization', async () => {
    const fixture = provider(), valid = token()
    const parts = valid.split('.'); parts[1] = Buffer.from(JSON.stringify({ sub: other, exp: 9999999999 })).toString('base64url')
    await expect(authorizeCoachingBearer(request(parts.join('.')), config, fixture.dependencies)).rejects.toMatchObject({ status: 401 })
    await expect(authorizeCoachingBearer(new Request(config.resource), config, fixture.dependencies)).rejects.toMatchObject({ status: 401 })
    expect(fixture.query.db.from).not.toHaveBeenCalled()
  })
  it('rejects provider owner mismatch', async () => {
    const fixture = provider(); fixture.state.user = other
    await expect(authorizeCoachingBearer(request(token()), config, fixture.dependencies)).rejects.toMatchObject({ status: 401 })
  })
  it('rejects a revoked grant with the same still-unexpired signed token', async () => {
    const fixture = provider(), jwt = token()
    await expect(authorizeCoachingBearer(request(jwt), config, fixture.dependencies)).resolves.toHaveProperty('principal')
    fixture.state.active = false
    await expect(authorizeCoachingBearer(request(jwt), config, fixture.dependencies)).rejects.toMatchObject({ status: 401 })
    expect(fixture.query.db.from).not.toHaveBeenCalled()
  })
  it('fails closed on UserInfo outage', async () => {
    const fixture = provider(); fixture.state.unavailable = true
    await expect(authorizeCoachingBearer(request(token()), config, fixture.dependencies)).rejects.toMatchObject({ status: 503 })
  })
  it.each([null, [], {}, { sub: 42 }])('fails closed on malformed UserInfo %j', async body => {
    const fixture = provider()
    fixture.dependencies.fetch = async () => Response.json(body)
    await expect(authorizeCoachingBearer(request(token()), config, fixture.dependencies)).rejects.toMatchObject({ status: 503 })
    expect(fixture.query.db.from).not.toHaveBeenCalled()
  })
  it.each([401, 403, 500, 503])('fails closed on UserInfo HTTP %s', async status => {
    const fixture = provider()
    fixture.dependencies.fetch = async () => new Response(null, { status })
    await expect(authorizeCoachingBearer(request(token()), config, fixture.dependencies)).rejects.toMatchObject({ status: status < 500 ? 401 : 503 })
    expect(fixture.query.db.from).not.toHaveBeenCalled()
  })
  it('rejects mismatched UserInfo despite a matching getUser identity', async () => {
    const fixture = provider()
    fixture.dependencies.fetch = async () => Response.json({ sub: other })
    await expect(authorizeCoachingBearer(request(token()), config, fixture.dependencies)).rejects.toMatchObject({ status: 401 })
    expect(fixture.query.db.from).not.toHaveBeenCalled()
  })
  it.each(['network', 'timeout', 'invalid JSON'])('fails closed on UserInfo %s failure', async failure => {
    const fixture = provider()
    fixture.dependencies.fetch = async () => {
      if (failure === 'invalid JSON') return new Response('not-json', { status: 200 })
      throw new DOMException('Synthetic provider failure', failure === 'timeout' ? 'TimeoutError' : 'NetworkError')
    }
    await expect(authorizeCoachingBearer(request(token()), config, fixture.dependencies)).rejects.toMatchObject({ status: 503 })
    expect(fixture.query.db.from).not.toHaveBeenCalled()
  })
  it('bounds the UserInfo request without caching or following redirects', async () => {
    const fixture = provider(), jwt = token()
    fixture.dependencies.fetch = vi.fn(async (_input, init) => {
      expect(init).toMatchObject({ redirect: 'error', cache: 'no-store' })
      expect(init?.signal).toBeInstanceOf(AbortSignal)
      expect(init?.headers).toMatchObject({ apikey: config.publicKey, Authorization: `Bearer ${jwt}` })
      return Response.json({ sub: owner })
    })
    await expect(authorizeCoachingBearer(request(jwt), config, fixture.dependencies)).resolves.toHaveProperty('principal')
    expect(fixture.dependencies.fetch).toHaveBeenCalledOnce()
  })
  it('submits an authenticated workout over MCP and reads the verified observation from the replay route', async () => {
    const sql = await workoutOutcomeFixture()
    const pilotToken = 'synthetic-http-workout-outcome-qualification'
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    vi.stubEnv('VERCEL_ENV', '')
    vi.stubEnv('SOCIUS_WORKOUT_OUTCOME_ENVIRONMENT', 'controlled')
    vi.stubEnv('SOCIUS_WORKOUT_OUTCOME_OWNER_ID', owner)
    vi.stubEnv('SOCIUS_WORKOUT_OUTCOME_REPLAY_TOKEN', pilotToken)
    const journal = vi.spyOn(supabaseServer, 'createServiceRoleClient').mockReturnValue(
      workoutJournalClient(sql) as unknown as ReturnType<typeof supabaseServer.createServiceRoleClient>)
    const fixture = provider()
    const signedClient = fixture.dependencies.client
    fixture.dependencies.client = jwt => {
      const db = signedClient(jwt)
      const records = mcpOwnerClient(sql, owner).db
      db.from = records.from
      db.rpc = records.rpc
      return db
    }
    const transport = new StreamableHTTPClientTransport(new URL(config.resource), {
      requestInit: { headers: { Authorization: 'Bearer ' + token() } },
      fetch: (input, init) => handleCoachingMcp(new Request(input, init), config, fixture.dependencies),
    })
    const client = new Client({ name: 'synthetic-workout-owner', version: '1' })
    try {
      await sql.query('INSERT INTO auth.users(id) VALUES ($1)', [owner])
      await sql.exec('SET ROLE authenticated')
      await sql.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [owner])
      await client.connect(transport)
      const field = { origin: 'athlete_reported', reviewState: 'athlete_confirmed', sourceReferences: [] }
      const record = { workout_date: '2026-09-19', input_text: 'synthetic HTTP save', blocks: [{ block_type: 'STRENGTH',
        segments: [{ rounds: null, events: [{ movement_name: 'Synthetic movement', performed: { reps: 3 } }] }] }] }
      const result = await client.callTool({ name: 'create_workout', arguments: { requestId: randomUUID(), record,
        provenance: { occurrence: field, fields: { input_text: field, workout_date: field, blocks: field, quantities: field } } } })
      expect(result.isError, JSON.stringify(result)).toBe(false)
      expect(result.structuredContent).toMatchObject({ activity: { state: 'saved', readback: 'verified_saved_revision' } })
      expect((await sql.query('SELECT user_id, workout_date::text AS day FROM workouts')).rows).toEqual([{ user_id: owner, day: record.workout_date }])
      const replay = await getWorkoutOutcomes(new Request(config.origin + '/api/ops/workout-save-outcomes', {
        headers: { Authorization: 'Bearer ' + pilotToken },
      }))
      expect(replay.status).toBe(200)
      expect(await replay.json()).toMatchObject({ next_cursor: '1', events: [{ environment: 'controlled', request_status: 'completed', outcome: 'verified' }] })
    } finally {
      await client.close()
      await sql.close()
      journal.mockRestore()
      vi.unstubAllEnvs()
    }
  }, 30_000)

  it('runs initialized/list/call through the authenticated stateless HTTP handler and refuses reuse after revocation', async () => {
    const fixture = provider(), jwt = token()
    const transport = new StreamableHTTPClientTransport(new URL(config.resource), {
      requestInit: { headers: { Authorization: `Bearer ${jwt}` } },
      fetch: (input, init) => handleCoachingMcp(new Request(input, init), config, fixture.dependencies),
    })
    const client = new Client({ name: 'synthetic-owner', version: '1.0.0' })
    try {
      await client.connect(transport)
      expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(['get_coaching_context', 'get_coaching_reference', 'get_activity_history', 'get_monthly_training_review', 'get_nutrition_trends', 'get_activity_record', 'get_activity_write_status'])
      const result = await client.callTool({ name: 'get_coaching_context', arguments: { tzOffset: 0 } })
      expect(result.isError, JSON.stringify(result)).toBe(false)
      expect(result.structuredContent).toHaveProperty('context')
      const reads = vi.mocked(fixture.query.db.from).mock.calls.length
      const reference = await client.callTool({ name: 'get_coaching_reference', arguments: { domains: ['conditioning'] } })
      expect(reference.isError, JSON.stringify(reference)).toBe(false)
      expect(reference.structuredContent).toMatchObject({
        reference: { version: 'external-coaching-0.3.2', reference: { domains: { conditioning: expect.arrayContaining([
          expect.stringContaining('Air Bike for 100 m: 8/6 cal (M/F)'),
          expect.stringContaining('Match work time and RPE'),
        ]) } } },
      })
      expect(fixture.query.db.from).toHaveBeenCalledTimes(reads)
      fixture.state.active = false
      await expect(client.callTool({ name: 'get_coaching_context', arguments: { tzOffset: 0 } })).rejects.toThrow()
      await expect(client.callTool({ name: 'get_coaching_reference', arguments: {} })).rejects.toThrow()
      expect(fixture.query.writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })
})

describe('production stateless MCP transport boundaries with synthetic OAuth only', () => {
  beforeEach(() => vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Unexpected external network') })))
  afterEach(() => {
    try { expect(fetch).not.toHaveBeenCalled() } finally { vi.unstubAllGlobals() }
  })

  const initialize = (protocolVersion = '2025-03-26', name = 'synthetic-byte-probe') => ({
    jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion, capabilities: {}, clientInfo: { name, version: '1' } },
  })
  function paddedInitialize(bytes: number, multibyte = false) {
    const body = JSON.stringify(initialize('2025-03-26', multibyte ? 'é'.repeat(16_000) : undefined))
    const padded = body + ' '.repeat(bytes - Buffer.byteLength(body, 'utf8'))
    expect(Buffer.byteLength(padded, 'utf8')).toBe(bytes)
    return padded
  }
  async function post(body: string, extraHeaders: Record<string, string> = {}) {
    const fixture = provider()
    const response = await handleCoachingMcp(new Request(config.resource, { method: 'POST', body, headers: {
      Authorization: `Bearer ${token()}`, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json', ...extraHeaders,
    } }), config, fixture.dependencies)
    expect(fixture.calls).toContain('/auth/v1/oauth/userinfo')
    expect(fixture.calls).not.toContain('/auth/v1/user/oauth/grants')
    expect(fixture.query.db.from).not.toHaveBeenCalled()
    expect(fixture.query.writes).not.toHaveBeenCalled()
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('vary')).toBe('Authorization, Cookie')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    expect(response.headers.get('mcp-session-id')).toBeNull()
    return response
  }

  it('HC-01 accepts exactly 65,536 UTF8 bytes at the actual handler', async () => {
    const response = await post(paddedInitialize(65_536))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(await response.json()).toMatchObject({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-03-26' } })
  })
  it('HC-02 rejects byte 65,537 even when Content-Length understates the body', async () => {
    const response = await post(paddedInitialize(65_537), { 'Content-Length': '1' })
    expect(response.status).toBe(413)
    expect(await response.json()).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: -32000, message: expect.stringContaining('65536') } })
  })
  it('HC-03 enforces UTF8 bytes rather than JavaScript character count', async () => {
    const body = paddedInitialize(65_537, true)
    expect(body.length).toBeLessThan(65_536)
    const response = await post(body)
    expect(response.status).toBe(413)
    const result = await response.json()
    expect(result).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: -32000 } })
    expect(JSON.stringify(result)).not.toContain('é')
  })
  it.each(['2025-03-26', 'synthetic-unsupported'])('HC-04 negotiates initialize version %s without inventing a rejection policy', async version => {
    const response = await post(JSON.stringify(initialize(version)))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ result: { protocolVersion: version === '2025-03-26' ? version : LATEST_PROTOCOL_VERSION } })
  })
  it.each([true, false])('HC-05 validates a noninitialize protocol header (supported=%s)', async supported => {
    const response = await post(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }), {
      'MCP-Protocol-Version': supported ? '2025-03-26' : 'synthetic-unsupported',
    })
    expect(response.status).toBe(supported ? 200 : 400)
    const result = await response.json()
    if (supported) expect(result).toMatchObject({ id: 2, result: { tools: expect.arrayContaining([expect.objectContaining({ name: 'get_coaching_reference' })]) } })
    else expect(result).toMatchObject({ jsonrpc: '2.0', error: { code: -32000 } })
  })
  it.each(['GET', 'DELETE'])('HC-06 rejects %s without even consulting the provider', async method => {
    const fixture = provider()
    const response = await handleCoachingMcp(new Request(config.resource, { method }), config, fixture.dependencies)
    expect(response.status).toBe(405); expect(response.headers.get('allow')).toBe('POST')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('vary')).toBe('Authorization, Cookie')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    expect(await response.text()).toBe('')
    expect(fixture.calls).toEqual([]); expect(fixture.query.db.from).not.toHaveBeenCalled(); expect(fixture.query.writes).not.toHaveBeenCalled()
  })
})

describe('access-token-only email OAuth with real SDK HS256 Auth verification fallback', () => {
  it('uses authenticated Auth verification without a JWKS key or ID token', async () => {
    const fixture = provider(true)
    const result = await authorizeCoachingBearer(request(hmacToken()), config, fixture.dependencies)
    expect(result.principal).toMatchObject({ subject: owner, clientId, resource: config.resource })
    expect(fixture.calls.filter(path => path === '/auth/v1/user')).toHaveLength(2)
    expect(fixture.calls).not.toContain('/auth/v1/.well-known/jwks.json')
    expect(fixture.calls).toContain('/auth/v1/oauth/userinfo')
    expect(fixture.calls).not.toContain('/auth/v1/user/oauth/grants')
    expect(fixture.query.db.from).not.toHaveBeenCalled()
  })
  it('accepts the strict resource binding alongside the preserved native audience', async () => {
    const fixture = provider(true)
    await expect(authorizeCoachingBearer(request(hmacToken({ aud: ['authenticated', config.resource] })), config, fixture.dependencies)).resolves.toHaveProperty('principal')
    expect(fixture.query.db.from).not.toHaveBeenCalled()
  })
  it.each([
    { iss: 'https://wrong.synthetic.invalid' }, { aud: 'authenticated' }, { client_id: other },
    { sub: other }, { role: 'service_role' }, { exp: 1 }, { scope: undefined }, { scope: 'openid email' },
  ])('retains signed access-token authorization checks for %j', async patch => {
    const fixture = provider(true)
    await expect(authorizeCoachingBearer(request(hmacToken(patch)), config, fixture.dependencies)).rejects.toMatchObject({ status: 401 })
    expect(fixture.query.db.from).not.toHaveBeenCalled()
  })
  it('rejects a wrong HMAC key and payload tampering through Auth verification', async () => {
    const fixture = provider(true), valid = hmacToken(), parts = valid.split('.')
    parts[1] = Buffer.from(JSON.stringify({ sub: other, exp: 9999999999 })).toString('base64url')
    for (const jwt of [hmacToken({}, randomBytes(32)), parts.join('.')]) {
      await expect(authorizeCoachingBearer(request(jwt), config, fixture.dependencies)).rejects.toMatchObject({ status: 401 })
    }
    expect(fixture.calls).not.toContain('/auth/v1/oauth/userinfo')
    expect(fixture.query.db.from).not.toHaveBeenCalled()
  })
  it('refuses broader token scopes and revoked sessions with the same still-valid token', async () => {
    const fixture = provider(true), jwt = hmacToken()
    await expect(authorizeCoachingBearer(request(jwt), config, fixture.dependencies)).resolves.toHaveProperty('principal')
    await expect(authorizeCoachingBearer(request(hmacToken({ scope: 'email openid' })), config, fixture.dependencies)).rejects.toMatchObject({ status: 401 })
    fixture.state.active = false
    await expect(authorizeCoachingBearer(request(jwt), config, fixture.dependencies)).rejects.toMatchObject({ status: 401 })
    expect(fixture.query.db.from).not.toHaveBeenCalled()
  })
  it('runs the email-scoped protocol tool with the HS256 access token', async () => {
    const fixture = provider(true), jwt = hmacToken()
    const client = new Client({ name: 'synthetic-email-owner', version: '1.0.0' })
    const transport = new StreamableHTTPClientTransport(new URL(config.resource), {
      requestInit: { headers: { Authorization: `Bearer ${jwt}` } },
      fetch: (input, init) => handleCoachingMcp(new Request(input, init), config, fixture.dependencies),
    })
    try {
      await client.connect(transport)
      const tools = await client.listTools()
      expect(tools.tools[0]._meta?.securitySchemes).toEqual([{ type: 'oauth2', scopes: ['email'] }])
      const result = await client.callTool({ name: 'get_coaching_context', arguments: { tzOffset: 0 } })
      expect(result.isError, JSON.stringify(result)).toBe(false)
      expect(result.structuredContent).toHaveProperty('context')
      expect(fixture.query.writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })
})

function cookieConsent() {
  let scope = 'email', name = 'Synthetic ChatGPT'
  const approve = vi.fn(async () => ({ data: { redirect_url: `${config.redirectUri}?code=synthetic&state=synthetic` }, error: null }))
  const deny = vi.fn(async () => ({ data: { redirect_url: `${config.redirectUri}?error=access_denied&state=synthetic` }, error: null }))
  const db = { auth: { getUser: vi.fn(async () => ({ data: { user: { id: owner, email: 'synthetic@example.invalid' } }, error: null })), oauth: {
    getAuthorizationDetails: vi.fn(async () => ({ data: { authorization_id: authorizationId, client: { id: clientId, name }, user: { id: owner }, scope }, error: null })),
    approveAuthorization: approve, denyAuthorization: deny,
  } } } as unknown as ReturnType<typeof createClient>
  return { db, approve, deny, changeScope: () => { scope = 'openid email' }, changeName: () => { name = 'Changed connection' } }
}
async function pendingConsent(db: ReturnType<typeof createClient>) {
  const consent = await readCoachingConsent(db, authorizationId, config)
  if (consent.kind !== 'pending') throw new Error('Expected pending fixture')
  return consent
}

describe('strict native success callback with bounded opaque values', () => {
  it('preserves opaque code/state without interpreting their contents', () => {
    const url = new URL(config.redirectUri)
    url.searchParams.set('code', 'opaque+/=code')
    url.searchParams.set('state', '{"not":"app metadata"} +/=opaque')
    expect(coachingConsentSuccessRedirect(url.href, config)).toBe(url.href)
  })
  it('accepts the exact byte boundaries and rejects the next byte', () => {
    const url = new URL(config.redirectUri)
    url.searchParams.set('code', 'x'.repeat(2048)); url.searchParams.set('state', 's'.repeat(4096))
    expect(coachingConsentSuccessRedirect(url.href, config)).toBe(url.href)
    for (const [key, value] of [['code', 'x'.repeat(2049)], ['state', 's'.repeat(4097)], ['state', 'é'.repeat(2049)]]) {
      const invalid = new URL(url); invalid.searchParams.set(key, value)
      expect(() => coachingConsentSuccessRedirect(invalid.href, config)).toThrow('Authorization response is unavailable')
    }
    expect(() => coachingConsentSuccessRedirect(`${config.redirectUri}?code=x&state=${'x'.repeat(8192)}`, config)).toThrow()
    // URL serialization expands raw Unicode; the outbound Location is bounded too.
    const expanding = `${config.redirectUri}?code=${'x'.repeat(2048)}&state=${'é'.repeat(2000)}`
    expect(expanding.length).toBeLessThan(8192)
    expect(new URL(expanding).href.length).toBeGreaterThan(8192)
    expect(() => coachingConsentSuccessRedirect(expanding, config)).toThrow()
  })
  it.each([
    undefined, null, {}, '', 'javascript:alert(1)',
    'https://evil.invalid/connector/oauth/synthetic-callback?code=x&state=y',
    'http://chatgpt.com/connector/oauth/synthetic-callback?code=x&state=y',
    'https://chatgpt.com:444/connector/oauth/synthetic-callback?code=x&state=y',
    'https://user@chatgpt.com/connector/oauth/synthetic-callback?code=x&state=y',
    'https://chatgpt.com/connector/oauth/synthetic-callback/../synthetic-callback?code=x&state=y',
    ...['', '?code=x', '?state=y', '?code=&state=y', '?code=x&state=', '?code=%20&state=y', '?code=x&state=%20',
      '?code=x&code=y&state=z', '?code=x&%63ode=y&state=z', '?code=x&state=y&state=z',
      '?code=x&state=y&access_token=private', '?code=x&state=y&id_token=private', '?code=x&state=y&error=denied',
      '?code=x&state=y&iss=foreign', '?code=x&state=y&next=https://evil.invalid', '?code=x&state=y#fragment', '?code=x&state=y#',
      '?code=x&state=%00', '?code=%0d%0a&state=y', '?code=x&state=y\n', '?code=x&state=y\\z',
    ].map(suffix => config.redirectUri + suffix),
  ])('rejects malformed/ambiguous or unregistered success value %#', value => {
    expect(() => coachingConsentSuccessRedirect(value, config)).toThrow('Authorization response is unavailable')
  })
})

describe('explicit owner consent decisions with no live grants', () => {
  // Trust the authenticated native response; do not invent omitted metadata.
  it('continues the native saved grant without another decision or inferred grant-list binding', async () => {
    const fixture = cookieConsent()
    const listGrants = vi.fn(async () => ({ data: [{ client: { id: clientId }, scopes: ['email'] }], error: null }))
    const revokeGrant = vi.fn()
    Object.assign(fixture.db.auth.oauth, { listGrants, revokeGrant })
    vi.mocked(fixture.db.auth.oauth.getAuthorizationDetails).mockResolvedValueOnce({
      data: { redirect_url: `${config.redirectUri}?code=synthetic-existing&state=synthetic` }, error: null,
    } as never)
    await expect(readCoachingConsent(fixture.db, authorizationId, config)).resolves.toEqual({
      kind: 'redirect', redirect: `${config.redirectUri}?code=synthetic-existing&state=synthetic`,
    })
    expect(fixture.db.auth.oauth.getAuthorizationDetails).toHaveBeenCalledExactlyOnceWith(authorizationId)
    expect(listGrants).not.toHaveBeenCalled(); expect(revokeGrant).not.toHaveBeenCalled()
    expect(fixture.approve).not.toHaveBeenCalled(); expect(fixture.deny).not.toHaveBeenCalled()
  })
  it.each([
    { user: null, error: null }, { user: { id: owner, is_anonymous: true }, error: null },
    { user: { id: owner }, error: { message: 'synthetic-private-owner-error' } },
  ])('requires provider-authenticated nonanonymous owner before reading a saved grant %#', async state => {
    const fixture = cookieConsent()
    vi.mocked(fixture.db.auth.getUser).mockResolvedValueOnce({ data: { user: state.user }, error: state.error } as never)
    await expect(readCoachingConsent(fixture.db, authorizationId, config)).rejects.toMatchObject({ status: 401 })
    expect(fixture.db.auth.oauth.getAuthorizationDetails).not.toHaveBeenCalled()
  })
  it.each(['expired', 'unknown', 'other-owner', 'unavailable'])('does not relay native provider rejection for %s', async failure => {
    const fixture = cookieConsent()
    vi.mocked(fixture.db.auth.oauth.getAuthorizationDetails).mockResolvedValueOnce({
      data: { redirect_url: `${config.redirectUri}?code=synthetic-private&state=synthetic-private` },
      error: { message: `synthetic-private-${failure}` },
    } as never)
    await expect(readCoachingConsent(fixture.db, authorizationId, config)).rejects.toMatchObject({ status: 400,
      message: 'Authorization request does not match this account and connection' })
    expect(fixture.approve).not.toHaveBeenCalled(); expect(fixture.deny).not.toHaveBeenCalled()
  })
  it.each([{ extra: true }, { authorization_id: authorizationId }, { client: { id: clientId } }])('rejects mixed redirect-only DTO %#', async extra => {
    const fixture = cookieConsent()
    vi.mocked(fixture.db.auth.oauth.getAuthorizationDetails).mockResolvedValueOnce({ data: {
      redirect_url: `${config.redirectUri}?code=synthetic&state=synthetic`, ...extra,
    }, error: null } as never)
    await expect(readCoachingConsent(fixture.db, authorizationId, config)).rejects.toMatchObject({ status: 400 })
  })
  it.each([{ client_id: other }, { scope: 'openid email' }])('opaque relay does not authorize a credential with other client/scope %#', async claims => {
    const cookie = cookieConsent(), bearer = provider()
    vi.mocked(cookie.db.auth.oauth.getAuthorizationDetails).mockResolvedValueOnce({
      data: { redirect_url: `${config.redirectUri}?code=synthetic&state=synthetic` }, error: null,
    } as never)
    expect((await readCoachingConsent(cookie.db, authorizationId, config)).kind).toBe('redirect')
    // No hidden metadata is inferred; the real token verifier enforces authority.
    await expect(authorizeCoachingBearer(request(token(claims)), config, bearer.dependencies)).rejects.toMatchObject({ status: 401 })
    expect(bearer.query.db.from).not.toHaveBeenCalled()
  })
  it('does not approve from an old snapshot after the provider returns only an existing-grant redirect', async () => {
    const fixture = cookieConsent(), consent = await pendingConsent(fixture.db)
    vi.mocked(fixture.db.auth.oauth.getAuthorizationDetails).mockResolvedValueOnce({
      data: { redirect_url: `${config.redirectUri}?code=synthetic-existing&state=synthetic` }, error: null,
    } as never)
    if (consent.kind !== 'pending') throw new Error('Expected pending fixture')
    await expect(decideCoachingConsent(fixture.db, new URLSearchParams({ authorization_id: authorizationId,
      decision: 'approve', snapshot: consent.snapshot }), config)).rejects.toMatchObject({ status: 409 })
    expect(fixture.approve).not.toHaveBeenCalled(); expect(fixture.deny).not.toHaveBeenCalled()
  })
  it.each(['30000000-0000-4000-8000-000000000001', 'a'.repeat(31), 'a'.repeat(33), 'A'.repeat(32), '0'.repeat(32), '1'.repeat(32), '8'.repeat(32), '9'.repeat(32), '_'.repeat(32), '-'.repeat(32), ' '.repeat(32), 'é'.repeat(32)])('rejects malformed frontend authorization ID %s before reading any account', async value => {
    const fixture = cookieConsent()
    await expect(readCoachingConsent(fixture.db, value, config)).rejects.toMatchObject({ status: 400 })
    expect(fixture.db.auth.getUser).not.toHaveBeenCalled()
    expect(fixture.db.auth.oauth.getAuthorizationDetails).not.toHaveBeenCalled()
    expect(fixture.approve).not.toHaveBeenCalled()
  })
  it('rejects a different provider request ID without approving', async () => {
    const fixture = cookieConsent()
    vi.mocked(fixture.db.auth.oauth.getAuthorizationDetails).mockResolvedValueOnce({ data: { authorization_id: authorizationId.toUpperCase(), client: { id: clientId }, user: { id: owner }, scope: 'email' }, error: null } as never)
    await expect(readCoachingConsent(fixture.db, authorizationId, config)).rejects.toMatchObject({ status: 400 })
    expect(fixture.approve).not.toHaveBeenCalled()
  })
  it('binds approval to the displayed authorization ID even when another request has the same owner, client and scope', async () => {
    const fixture = cookieConsent(), consent = await pendingConsent(fixture.db)
    const changedId = 'b'.repeat(32)
    vi.mocked(fixture.db.auth.oauth.getAuthorizationDetails).mockResolvedValueOnce({ data: { authorization_id: changedId, client: { id: clientId, name: 'Synthetic ChatGPT' }, user: { id: owner }, scope: 'email' }, error: null } as never)
    await expect(decideCoachingConsent(fixture.db, new URLSearchParams({ authorization_id: changedId, decision: 'approve', snapshot: consent.snapshot }), config)).rejects.toMatchObject({ status: 409 })
    expect(fixture.approve).not.toHaveBeenCalled()
  })
  it('reads exact permissions without approving or denying', async () => {
    const fixture = cookieConsent(), consent = await pendingConsent(fixture.db)
    expect(consent.scopes).toEqual(['email'])
    expect(fixture.approve).not.toHaveBeenCalled(); expect(fixture.deny).not.toHaveBeenCalled()
  })
  it.each(['approve', 'deny'])('performs only the explicit %s decision', async decision => {
    const fixture = cookieConsent(), consent = await pendingConsent(fixture.db)
    const result = await decideCoachingConsent(fixture.db, new URLSearchParams({ authorization_id: authorizationId, decision, snapshot: consent.snapshot }), config)
    expect(result).toContain(decision === 'approve' ? 'code=synthetic' : 'error=access_denied')
    expect(fixture.approve).toHaveBeenCalledTimes(decision === 'approve' ? 1 : 0)
    expect(fixture.deny).toHaveBeenCalledTimes(decision === 'deny' ? 1 : 0)
  })
  it('refuses an expanded OIDC request before submission rather than requiring a signing migration', async () => {
    const fixture = cookieConsent(), consent = await pendingConsent(fixture.db)
    fixture.changeScope()
    await expect(decideCoachingConsent(fixture.db, new URLSearchParams({ authorization_id: authorizationId, decision: 'approve', snapshot: consent.snapshot }), config)).rejects.toMatchObject({ status: 400 })
    expect(fixture.approve).not.toHaveBeenCalled()
  })
  it('requires a fresh review if the displayed connection details change', async () => {
    const fixture = cookieConsent(), consent = await pendingConsent(fixture.db)
    fixture.changeName()
    await expect(decideCoachingConsent(fixture.db, new URLSearchParams({ authorization_id: authorizationId, decision: 'approve', snapshot: consent.snapshot }), config)).rejects.toMatchObject({ status: 409 })
    expect(fixture.approve).not.toHaveBeenCalled()
  })
  it('rejects a provider request belonging to another owner or client', async () => {
    const fixture = cookieConsent()
    await expect(readCoachingConsent(fixture.db, authorizationId, { ...config, clientId: other })).rejects.toMatchObject({ status: 400 })
    vi.mocked(fixture.db.auth.getUser).mockResolvedValueOnce({ data: { user: { id: other } }, error: null } as never)
    await expect(readCoachingConsent(fixture.db, authorizationId, config)).rejects.toMatchObject({ status: 400 })
    expect(fixture.approve).not.toHaveBeenCalled()
  })
  it.each(['https://evil.invalid/callback?code=x', `${config.redirectUri}/extra?code=x`, `${config.redirectUri}#access_token=x`, `${config.redirectUri}?access_token=x`])('rejects an unregistered or token-bearing redirect %s', value => {
    expect(() => coachingConsentRedirect(value, config)).toThrow()
  })
})

describe('disabled-by-default project and callback configuration', () => {
  const environment = { SOCIUS_MCP_ENABLED: 'true', SOCIUS_MCP_ORIGIN: config.origin, SOCIUS_MCP_CLIENT_ID: clientId,
    SOCIUS_MCP_REDIRECT_URI: config.redirectUri, NEXT_PUBLIC_SUPABASE_URL: 'https://auolnfwetmfcwhtvakzy.supabase.co', NEXT_PUBLIC_SUPABASE_ANON_KEY: config.publicKey }
  it('requires explicit configuration and the actual selected callback', () => {
    expect(() => coachingOAuthConfig({})).toThrow('not configured')
    expect(coachingOAuthConfig(environment).resource).toBe(config.resource)
  })
  it.each([{ SOCIUS_MCP_ENABLED: 'false' }, { SOCIUS_MCP_REDIRECT_URI: '' }, { SOCIUS_MCP_REDIRECT_URI: 'https://evil.invalid/callback' },
    { NEXT_PUBLIC_SUPABASE_URL: 'https://other.supabase.co' }, { NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_secret_forbidden' }])('fails closed for %j', patch => {
    expect(() => coachingOAuthConfig({ ...environment, ...patch })).toThrow('not configured')
  })
})
