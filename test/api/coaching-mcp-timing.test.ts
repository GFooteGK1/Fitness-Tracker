import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GET, POST } from '../../app/api/mcp/route'
import type { CoachingOAuthConfig } from '../../app/lib/auth/coaching-oauth'
import type { CoachingMcpDependencies } from '../../app/lib/coach/coaching-mcp-http'

const fixture = vi.hoisted(() => ({
  owner: '10000000-0000-4000-8000-000000000001',
  other: '10000000-0000-4000-8000-000000000002',
  token: 'synthetic-bearer-timing-canary',
  marker: 'synthetic-request-payload-canary',
  origin: 'https://socius.synthetic.invalid',
  active: true, mismatch: false,
  from: vi.fn(() => { throw new Error('A shell request must make no domain reads') }),
}))

vi.mock('../../app/lib/coach/coaching-mcp-http', async (original) => {
  const transport = await original<typeof import('../../app/lib/coach/coaching-mcp-http')>()
  return {
    ...transport,
    handleCoachingMcp: (...[req, config, _dependencies, timing]: Parameters<typeof transport.handleCoachingMcp>) => {
      const dependencies = {
        client: () => ({
          from: fixture.from,
          auth: {
            getClaims: async () => ({ data: { claims: {
              iss: config.issuer, aud: config.resource, client_id: config.clientId, sub: fixture.owner,
              role: 'authenticated', scope: 'email', session_id: '30000000-0000-4000-8000-000000000001',
              exp: Math.floor(Date.now() / 1000) + 600,
            } }, error: null }),
            getUser: async () => ({ data: { user: { id: fixture.mismatch ? fixture.other : fixture.owner } }, error: null }),
          },
        } as unknown as ReturnType<CoachingMcpDependencies['client']>),
        fetch: async () => fixture.active ? Response.json({ sub: fixture.owner }) : new Response(null, { status: 403 }),
      } satisfies CoachingMcpDependencies
      return transport.handleCoachingMcp(req, config, dependencies, timing)
    },
  }
})

vi.mock('../../app/lib/auth/coaching-oauth', async (original) => {
  const auth = await original<typeof import('../../app/lib/auth/coaching-oauth')>()
  const config: CoachingOAuthConfig = {
    origin: fixture.origin, supabaseUrl: 'https://auth.synthetic.invalid',
    issuer: 'https://auth.synthetic.invalid/auth/v1', resource: fixture.origin + '/api/mcp',
    clientId: '20000000-0000-4000-8000-000000000001', publicKey: 'sb_publishable_synthetic',
    redirectUri: 'https://chatgpt.com/connector/oauth/synthetic-callback',
    resourceMetadataUrl: fixture.origin + '/.well-known/oauth-protected-resource/api/mcp',
  }
  return { ...auth, coachingOAuthConfig: () => config, coachingOAuthDiscovery: () => config }
})

const logLines: string[] = []
const method = (name: string, params: unknown = {}, id: number = 7) => ({ jsonrpc: '2.0', id, method: name, params })
const launch = () => method('tools/call', { name: 'open_socius_today', arguments: {} })
const widget = () => method('resources/read', { uri: 'ui://socius/today-v26.html' })
const headers = { Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' }
const enable = () => vi.stubEnv('SOCIUS_MCP_TIMING_UNTIL', new Date(Date.now() + 60_000).toISOString())
const disable = () => vi.stubEnv('SOCIUS_MCP_TIMING_UNTIL', undefined)

async function post(body: unknown, options: { auth?: boolean; origin?: string; raw?: string } = {}) {
  const request = new Request(fixture.origin + '/api/mcp', {
    method: 'POST',
    headers: {
      ...headers, ...(options.auth === false ? {} : { Authorization: 'Bearer ' + fixture.token }),
      ...(options.origin ? { Origin: options.origin } : {}),
    },
    body: options.raw ?? JSON.stringify(body),
  })
  return POST(request)
}

async function signature(res: Response) {
  return { status: res.status, headers: [...res.headers], body: await res.text() }
}

function logs() {
  return logLines.map(line => {
    const event = JSON.parse(line)
    expect(Object.keys(event).sort()).toEqual([
      'authCompletedAfterMs', 'enteredAtMs', 'event', 'parsedAfterMs', 'requestId', 'respondedAfterMs', 'stage',
    ])
    expect(event.event).toBe('socius_mcp_timing')
    expect(event.requestId).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
    expect(event.enteredAtMs).toBeGreaterThan(0)
    expect(event.respondedAfterMs).toBeGreaterThanOrEqual(0)
    expect(line).not.toContain(fixture.marker)
    expect(line).not.toContain(fixture.token)
    expect(line).not.toContain(fixture.owner)
    expect(line).not.toContain(fixture.other)
    expect(line).not.toContain('ui://')
    return event
  })
}

beforeEach(() => {
  logLines.length = 0
  fixture.active = true
  fixture.mismatch = false
  fixture.from.mockClear()
  vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', fixture.owner)
  vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'false')
  vi.stubEnv('SOCIUS_MCP_ACTIVITY_UI_ENABLED', 'false')
  vi.stubEnv('SOCIUS_MCP_COACHING_REQUIREMENTS_ENABLED', 'false')
  disable()
  vi.spyOn(console, 'info').mockImplementation(line => { logLines.push(String(line)) })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

it('keeps normal launch and HTML byte-for-byte and emits timings only inside the enabled window', async () => {
  const baselineLaunch = await signature(await post(launch()))
  const baselineResource = await signature(await post(widget()))
  expect(baselineLaunch.status).toBe(200)
  expect(JSON.parse(baselineLaunch.body).result).toMatchObject({
    content: [{ type: 'text', text: 'SociusFit Today opened.' }],
  })
  expect(baselineResource.status).toBe(200)
  expect(JSON.parse(baselineResource.body).result.contents[0].text).toContain('Today</h1>')
  expect(logLines).toHaveLength(0)

  vi.stubEnv('SOCIUS_MCP_TIMING_UNTIL', new Date(Date.now() + 11 * 60_000).toISOString())
  expect(await signature(await post(launch()))).toEqual(baselineLaunch)
  expect(logLines).toHaveLength(0)
  vi.stubEnv('SOCIUS_MCP_TIMING_UNTIL', 'invalid-date')
  expect(await signature(await post(launch()))).toEqual(baselineLaunch)
  vi.stubEnv('SOCIUS_MCP_TIMING_UNTIL', new Date(Date.now() - 10).toISOString())
  expect(await signature(await post(widget()))).toEqual(baselineResource)
  expect(logLines).toHaveLength(0)

  enable()
  const [open, html] = await Promise.all([post(launch()), post(widget())])
  expect(await signature(open)).toEqual(baselineLaunch)
  expect(await signature(html)).toEqual(baselineResource)

  const events = logs()
  expect(events.map(event => event.stage).sort()).toEqual(['today_launch', 'today_resource'])
  expect(new Set(events.map(event => event.requestId)).size).toBe(2)
  for (const event of events) {
    expect(event.authCompletedAfterMs).toBeGreaterThanOrEqual(0)
    expect(event.parsedAfterMs).toBeGreaterThanOrEqual(event.authCompletedAfterMs)
    expect(event.respondedAfterMs).toBeGreaterThanOrEqual(event.parsedAfterMs)
  }
  expect(fixture.from).not.toHaveBeenCalled()
})

it('classifies parsed stages using fixed labels and logs no user-controlled method, URI, or arguments', async () => {
  enable()
  const call = method('tools/call', { name: fixture.marker, arguments: { value: fixture.marker } })
  const cases = [
    { input: method('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: fixture.marker, version: '1' } }), stage: 'initialize', status: 200 },
    { input: { jsonrpc: '2.0', method: 'notifications/initialized' }, stage: 'initialized', status: 202 },
    { input: method('tools/list'), stage: 'tools_list', status: 200 },
    { input: method('resources/list'), stage: 'resources_list', status: 200 },
    { input: call, stage: 'other', status: 200 },
    { input: method('resources/read', { uri: 'ui://socius/' + fixture.marker }), stage: 'other', status: 200 },
    { input: [launch(), method('resources/read', { uri: 'ui://socius/today-v25.html' }, 8)], stage: 'batch', status: 200 },
  ]
  for (const entry of cases) {
    const res = await post(entry.input)
    expect(res.status).toBe(entry.status)
    await res.text()
  }
  expect(logs().map(event => event.stage)).toEqual(cases.map(entry => entry.stage))
  expect(fixture.from).not.toHaveBeenCalled()
})

it('preserves unauthenticated, revoked, wrong-owner, wrong-origin and parser rejection responses', async () => {
  const cases = [
    { call: () => post(launch(), { auth: false }), status: 401, authCompleted: false },
    { call: () => post(launch(), { origin: 'https://foreign.synthetic.invalid' }), status: 400, authCompleted: false },
    { call: () => {
      fixture.active = false
      return post(launch()).finally(() => { fixture.active = true })
    }, status: 401, authCompleted: false },
    { call: () => {
      fixture.mismatch = true
      return post(launch()).finally(() => { fixture.mismatch = false })
    }, status: 401, authCompleted: false },
    { call: () => post(null, { raw: '["' + fixture.marker }), status: 400, authCompleted: true },
    { call: () => post(null, { raw: JSON.stringify({ value: fixture.marker.repeat(4000) }) }), status: 413, authCompleted: true },
    { call: () => GET(new Request(fixture.origin + '/api/mcp', { method: 'GET' })), status: 405, authCompleted: false },
  ]
  for (const entry of cases) {
    disable()
    const baseline = await signature(await entry.call())
    expect(baseline.status).toBe(entry.status)
    enable()
    expect(await signature(await entry.call())).toEqual(baseline)
  }
  const events = logs()
  expect(events).toHaveLength(cases.length - 1)
  expect(events.every(event => event.stage === 'unobserved' && event.parsedAfterMs === null)).toBe(true)
  expect(events.map(event => event.authCompletedAfterMs !== null)).toEqual(cases.slice(0, -1).map(entry => entry.authCompleted))
  expect(fixture.from).not.toHaveBeenCalled()
})

it('returns the same successful response even when the log sink throws', async () => {
  const baseline = await signature(await post(launch()))
  enable()
  vi.mocked(console.info).mockImplementationOnce(() => { throw new Error('Synthetic log sink unavailable') })
  expect(await signature(await post(launch()))).toEqual(baseline)
})

it('stops emitting at the cutoff even for a request that entered earlier', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const start = Date.parse('2026-12-22T00:00:00Z')
    vi.setSystemTime(start)
    vi.stubEnv('SOCIUS_MCP_TIMING_UNTIL', new Date(start + 500).toISOString())
    const pending = post(launch())
    vi.setSystemTime(start + 501)
    expect((await pending).status).toBe(200)
    expect(logLines).toHaveLength(0)
  } finally {
    vi.useRealTimers()
  }
})
