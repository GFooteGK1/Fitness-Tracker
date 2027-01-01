import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { handleCoachingMcp } from '../../app/lib/coach/coaching-mcp-http'
import type { CoachingBearerDependencies, CoachingOAuthConfig } from '../../app/lib/auth/coaching-oauth'
import { contextClient, contextRows, type ContextRows } from '../fixtures/coaching-context'
import { scoredRows } from '../fixtures/whoop-context'
import { workSnapshot } from '../fixtures/coach-performed-work'
import { reviewedRollingWeek } from '../fixtures/reviewed-rolling-week'

const owner = '10000000-0000-4000-8000-000000000001'
const other = '10000000-0000-4000-8000-000000000002'
const now = '2026-10-19T00:13:53.447Z'
const config: CoachingOAuthConfig = {
  origin: 'https://socius.synthetic.invalid',
  supabaseUrl: 'https://auth.synthetic.invalid',
  issuer: 'https://auth.synthetic.invalid/auth/v1',
  resource: 'https://socius.synthetic.invalid/api/mcp',
  clientId: '20000000-0000-4000-8000-000000000001',
  publicKey: 'sb_publishable_synthetic',
  redirectUri: 'https://chatgpt.com/connector/oauth/synthetic-callback',
  resourceMetadataUrl: 'https://socius.synthetic.invalid/.well-known/oauth-protected-resource/api/mcp',
}
const resourceUri = 'ui://socius/today-v32.html'
const legacyResourceUris = [
  'ui://socius/today.html', 'ui://socius/today-v2.html', 'ui://socius/today-v4.html',
  'ui://socius/today-v5.html', 'ui://socius/today-v6.html', 'ui://socius/today-v7.html',
  'ui://socius/today-v8.html', 'ui://socius/today-v9.html', 'ui://socius/today-v10.html', 'ui://socius/today-v11.html',
  'ui://socius/today-v12.html', 'ui://socius/today-v13.html', 'ui://socius/today-v14.html',
  'ui://socius/today-v15.html', 'ui://socius/today-v16.html',
  'ui://socius/today-v17.html', 'ui://socius/today-v18.html', 'ui://socius/today-v19.html',
  'ui://socius/today-v20.html', 'ui://socius/today-v21.html', 'ui://socius/today-v22.html',
  'ui://socius/today-v23.html',
  'ui://socius/today-v24.html',
  'ui://socius/today-v25.html',
  'ui://socius/today-v26.html',
  'ui://socius/today-v27.html',
  'ui://socius/today-v28.html',
  'ui://socius/today-v29.html',
  'ui://socius/today-v30.html',
  'ui://socius/today-v31.html',
]
const legacyActivityUris = ['ui://socius/activity.html', 'ui://socius/activity-v2.html']
const activityUri = 'ui://socius/activity-v3.html'
const draftUri = 'ui://socius/session-draft-v5.html'
const title = 'Saved easy session'
const today = (args: Record<string, unknown>) => ({ name: 'open_socius_today', arguments: args })
const typical = { stress: 'usual', fatigue: 'usual', sleep: 'usual' }
const legacyAnswers = { ...typical, soreness: 'higher', motivation: 'usual' }
const answers = { stress: 2, fatigue: 4, sleep: 5, soreness: 1, motivation: 5 }
const shadows = { stress: 'higher', fatigue: 'lower', sleep: 'better', soreness: 'higher', motivation: 'higher' }
const storedRatings = { ...shadows, stress_rating: 2, fatigue_rating: 4, sleep_rating: 5, soreness_rating: 1, motivation_rating: 5 }
const localDate = '2026-10-18'
const startName = 'start_socius_morning_check_in'
const saveName = 'save_socius_today_check_in'
const saveArguments = { date: localDate, tzOffset: 360, checkIn: answers }
const saveCall = (overrides: Record<string, unknown> = {}) => ({ name: saveName, arguments: { ...saveArguments, ...overrides } })
const checkInTable = 'coach_daily_checkins'

function checkInStorage(records: ContextRows[string] = []) {
  const mismatches = { value: { soreness_rating: 2 }, owner: { user_id: other }, date: { local_date: '2026-10-17' } }
  const storage = { records, failure: null as 'database' | keyof typeof mismatches | null }
  const upsert = vi.fn((row: Record<string, unknown>, options: { onConflict: string }) => {
    expect(options.onConflict).toBe('user_id,local_date')
    return {
      select: (columns: string) => ({
        single: async () => {
          if (storage.failure === 'database') return { data: null, error: { message: 'private check-in storage detail' } }
          const index = records.findIndex(record => record.user_id === row.user_id && record.local_date === row.local_date)
          if (index === -1) records.push({ ...row })
          else {
            const existing = records[index]
            const fields = Object.keys(answers)
            const changesLegacy = !Object.hasOwn(row, 'stress_rating') && fields.some(field => row[field] !== existing[field])
            const cleared = changesLegacy ? Object.fromEntries(fields.map(field => [`${field}_rating`, null])) : {}
            records[index] = { ...existing, ...row, ...cleared }
          }
          const saved = records[index === -1 ? records.length - 1 : index]
          const selected = Object.fromEntries(columns.split(',').map(column => column.trim()).map(column => [column, saved[column]]))
          if (storage.failure) Object.assign(selected, mismatches[storage.failure])
          return { data: selected, error: null }
        },
      }),
    }
  })
  return { storage, upsert }
}

async function connect(subject = owner, setup?: (rows: ContextRows) => void, checkIns?: ReturnType<typeof checkInStorage>,
  fixtureOptions?: Parameters<typeof contextClient>[1]) {
  const rows = contextRows()
  rows.workouts = [{ ...workSnapshot().workouts[0], id: 'owner-saved-workout', workout_date: '2026-10-18',
    execution_status: 'completed', rpe: 7.5,
    created_at: '2026-10-18T10:00:00.000Z', updated_at: '2026-10-18T10:00:00.000Z',
    notes: 'private workout notes', input_text: 'private workout attachment' }]
  setup?.(rows)
  for (const records of Object.values(rows)) for (const row of records) row.user_id = subject
  if (checkIns) rows[checkInTable] = checkIns.storage.records
  const fixture = contextClient(rows, fixtureOptions)
  if (checkIns) {
    const from = vi.mocked(fixture.db.from)
    const original = from.getMockImplementation()!
    from.mockImplementation(table => {
      const query = original(table)
      return table === checkInTable ? Object.assign(query, { upsert: checkIns.upsert }) : query
    })
  }

  // Mock the provider SDK boundary. The mounted handler still checks the claims,
  // current Auth user, and live OAuth session on every protocol request.
  const session = { active: true, authSubject: subject }
  Object.assign(fixture.db.auth, {
    getClaims: async () => ({ data: { claims: {
      iss: config.issuer, aud: config.resource, client_id: config.clientId, sub: subject,
      role: 'authenticated', scope: 'email', session_id: '30000000-0000-4000-8000-000000000001',
      exp: Math.floor(Date.now() / 1000) + 600,
    } }, error: null }),
    getUser: async () => ({ data: { user: { id: session.authSubject } }, error: null }),
  })
  const dependencies: CoachingBearerDependencies = {
    client: () => fixture.db,
    fetch: async (input, init) => {
      expect(String(input)).toBe(`${config.issuer}/oauth/userinfo`)
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer synthetic-token')
      return session.active ? Response.json({ sub: subject }) : new Response(null, { status: 403 })
    },
  }
  const request = (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
    handleCoachingMcp(new Request(input, init), config, dependencies)
  async function openClient() {
    const client = new Client({ name: 'synthetic-today-client', version: '1.0.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(config.resource), {
      requestInit: { headers: { Authorization: 'Bearer synthetic-token' } },
      fetch: request,
    }))
    return client
  }
  return { ...fixture, client: await openClient(), openClient, request, rows, session }
}

describe('private Socius Today sidebar over authenticated stateless MCP', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', undefined)
    vi.stubEnv('SOCIUS_MCP_ACTIVITY_UI_ENABLED', undefined)
    vi.stubEnv('SOCIUS_MCP_COACHING_REQUIREMENTS_ENABLED', undefined)
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'false')
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

  it('launches the full local-day widget from chat, without exposing note text or allowing writes', async () => {
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    const { client, writes } = await connect(owner, rows => {
      rows.coach_daily_notes = [{ local_date: '2026-10-18', note: 'Heavy legs' }, { local_date: '2026-10-17', note: 'Old note' }]
    })
    try {
      const { tools } = await client.listTools()
      expect(tools.find(t => t.name === 'show_socius_today')).toMatchObject({
        annotations: { readOnlyHint: true }, _meta: { ui: { resourceUri, visibility: ['model'] } },
      })
      expect(tools.some(t => t.name === 'save_socius_daily_note')).toBe(false)
      await expect(client.callTool({ name: 'save_socius_daily_note', arguments: {} })).rejects.toThrow('Unknown tool')
      const launch = await client.callTool({ name: 'show_socius_today', arguments: {} })
      const dashboardUrl = 'https://chatgpt.com/mcp-app/asdk_app_6ad54593c0d08191a17777b34a115172/open_socius_today'
      expect(launch.content).toEqual([{ type: 'text', text: '[Open Today](' + dashboardUrl + ')' }])
      expect(launch.structuredContent).toEqual({ dashboardUrl })
      expect(launch._meta).toBeUndefined()
      expect((await client.callTool({ name: 'show_socius_today', arguments: { whoopOnly: true } })).isError).toBe(true)
      const full = await client.callTool(today({ tzOffset: 360 }))
      expect(full._meta?.today).toMatchObject({ date: '2026-10-18', dailyNotes: { notes: ['Heavy legs'], more: false },
        sessions: expect.any(Array), recovery: expect.any(Object), checkIn: { status: 'missing' } })
      expect(JSON.stringify(full.content)).not.toContain('Heavy legs')
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('saves separate daily observations once and recovers a lost reply across sessions', async () => {
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    const { client, openClient, db, rows, session } = await connect()
    const records: ContextRows[string] = []
    rows.coach_daily_notes = records
    let fail = true
    const from = vi.mocked(db.from)
    const original = from.getMockImplementation()!
    from.mockImplementation(table => {
      const query = original(table)
      if (table !== 'coach_daily_notes') return query
      return Object.assign(query, {
        async insert(data: Record<string, unknown>) {
          if (records.some(row => row.request_id === data.request_id)) return { error: { code: '23505' } }
          records.push({ ...data, user_id: owner })
          return { error: null }
        },
        async maybeSingle() {
          if (fail) { fail = false; throw new Error('private provider detail') }
          const result = await query.select('*')
          return { data: result.data?.[0] }
        },
      })
    })
    const name = 'save_socius_daily_note'
    const args = { requestId: '40000000-0000-4000-8000-000000000012', date: '2026-10-18', timezone: 'America/Chicago', note: 'Slept poorly. Legs heavy.' }
    const save = (change = {}) => client.callTool({ name, arguments: { ...args, ...change } })
    try {
      expect((await client.listTools()).tools.find(t => t.name === name)?.annotations?.readOnlyHint).toBe(false)
      session.authSubject = other
      await expect(save()).rejects.toThrow()
      session.authSubject = owner
      for (const invalid of [{ note: '  ' }, { note: 'a'.repeat(1001) }, { user_id: other }, { date: '2026-10-19' },
        { date: '2026-09-31' }, { requestId: 'bad' }, { timezone: 'bad time' }, { timezone: undefined, ratings: {} }]) {
        expect((await save(invalid)).isError).toBe(true)
      }
      expect(records).toHaveLength(0)
      expect((await save()).structuredContent).toMatchObject({ status: 'unconfirmed' })
      const second = await openClient()
      try {
        expect((await second.callTool({ name, arguments: args })).structuredContent).toMatchObject({ status: 'saved' })
        expect((await save({ note: 'Changed' })).structuredContent).toMatchObject({ status: 'conflict' })
        expect((await save({ requestId: other, note: 'Feeling better' })).structuredContent).toMatchObject({ status: 'saved' })
        const dashboard = await second.callTool(today({ tzOffset: 360 }))
        expect(dashboard._meta?.today).toMatchObject({ dailyNotes: { notes: [args.note, 'Feeling better'] }, checkIn: { status: 'missing' } })
        expect(records).toHaveLength(2)
      } finally { await second.close() }
    } finally { await client.close() }
  })

  it.each([undefined, other])('hides Today from a valid connection unless the verified subject matches %s', async pilot => {
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', pilot)
    vi.stubEnv('SOCIUS_MCP_ACTIVITY_UI_ENABLED', 'true')
    const { client, request, db, writes } = await connect()
    try {
      expect(client.getServerCapabilities()?.resources).toBeUndefined()
      expect((await client.listTools()).tools.map(tool => tool.name)).toEqual([
        'get_coaching_context', 'get_coaching_reference', 'get_activity_history', 'get_monthly_training_review', 'get_nutrition_trends', 'get_activity_record', 'get_activity_write_status',
      ])
      await expect(client.callTool(today({ tzOffset: 360, user_id: pilot }))).rejects.toMatchObject({ code: -32602 })
      await expect(client.callTool(today({ tzOffset: 360, checkIn: typical }))).rejects.toMatchObject({ code: -32602 })
      await expect(client.callTool({ name: 'show_socius_activity', arguments: { date: '2026-10-18', timezone: 'America/Chicago' } }))
        .rejects.toMatchObject({ code: -32602 })
      await expect(client.callTool({ name: 'read_socius_nutrition', arguments: { timezone: 'America/Chicago' } }))
        .rejects.toMatchObject({ code: -32602 })
      await expect(client.callTool({ name: 'read_socius_training_progress', arguments: { timezone: 'America/Chicago' } }))
        .rejects.toMatchObject({ code: -32602 })
      for (const uri of [resourceUri, ...legacyResourceUris]) {
        const resource = await request(config.resource, {
          method: 'POST',
          headers: { Authorization: 'Bearer synthetic-token', 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 42, method: 'resources/read', params: { uri } }),
        })
        expect(await resource.json()).toMatchObject({ id: 42, error: { code: -32601 } })
      }
      expect(db.from).not.toHaveBeenCalled()
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it.each([
    { pilot: owner, subject: owner, toolsAvailable: true },
    { pilot: owner, subject: other, toolsAvailable: false },
    { pilot: undefined, subject: owner, toolsAvailable: false },
  ])('limits coaching profile tools to the configured pilot without narrowing existing tools ($toolsAvailable)',
    async ({ pilot, subject, toolsAvailable }) => {
      vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', pilot)
      vi.stubEnv('SOCIUS_MCP_COACHING_REQUIREMENTS_ENABLED', 'true')
      vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
      const { client, db, writes } = await connect(subject)
      try {
        const tools = (await client.listTools()).tools.map(tool => tool.name)
        expect(tools).toContain('get_coaching_context')
        expect(tools).toContain('create_meal')
        for (const name of ['get_coaching_profile', 'save_coaching_requirement', 'correct_linked_coaching_goal']) {
          expect(tools.includes(name)).toBe(toolsAvailable)
          expect(client.getInstructions()?.includes(name)).toBe(toolsAvailable)
          // Invalid arguments reach tool validation only for the configured pilot.
          const result = client.callTool({ name, arguments: { unexpected: true } })
          if (toolsAvailable) await expect(result).resolves.toMatchObject({ isError: true })
          else await expect(result).rejects.toMatchObject({ code: -32602 })
        }
        expect(db.from).not.toHaveBeenCalled()
        expect(writes).not.toHaveBeenCalled()
      } finally { await client.close() }
    })

  it('advertises the read-only app, serves static HTML and opens with empty arguments without reading domain data', async () => {
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    const { client, db, writes } = await connect()
    try {
      expect(client.getServerCapabilities()?.resources).toEqual({})
      expect(client.getInstructions()).toContain('use prepare_today_session_draft before authoring')
      expect(client.getInstructions()).toContain('Factual reads and general coaching references do not authorize a draft.')
      expect(client.getInstructions()).toContain('Confirm saving to Today only when save_today_session_draft returns savedToToday: true.')
      const tools = (await client.listTools()).tools
      expect(tools.find(tool => tool.name === 'get_coaching_context')?.description).toContain('factual context')
      expect(tools.find(tool => tool.name === 'prepare_today_session_draft')?.description).toContain('including on a rest day')
      expect(tools.find(tool => tool.name === 'prepare_today_session_draft')?.description).toContain('any other result or tool error')
      expect(tools.find(tool => tool.name === 'show_today_session_draft')?.description).toContain('savedToToday: false')
      expect(tools).toEqual(expect.arrayContaining([expect.objectContaining({
        name: today({}).name, annotations: expect.objectContaining({ readOnlyHint: true }),
        icons: ['light', 'dark'].map(theme => ({
          src: expect.stringMatching(/^data:image\/svg\+xml;base64,[A-Za-z0-9+/]+=*$/), mimeType: 'image/svg+xml', sizes: ['any'], theme,
        })),
        _meta: expect.objectContaining({
          securitySchemes: [{ type: 'oauth2', scopes: ['email'] }],
          ui: expect.objectContaining({ resourceUri }),
          'openai/ui': expect.objectContaining({ entrypoints: [{ type: 'global' }, { type: 'thread' }] }),
        }),
      })]))
      expect(tools.every(tool => tool.annotations?.readOnlyHint === true)).toBe(true)
      expect(tools.map(tool => tool.name)).not.toContain(startName)
      expect(client.getInstructions()).not.toContain(startName)
      await expect(client.callTool({ name: startName, arguments: {} })).rejects.toMatchObject({ code: -32602 })
      expect(await client.listResources()).toMatchObject({ resources: [
        { uri: resourceUri, mimeType: 'text/html;profile=mcp-app' },
        { uri: draftUri, mimeType: 'text/html;profile=mcp-app' },
      ] })
      const resource = await client.readResource({ uri: resourceUri })
      expect(resource.contents).toMatchObject([{
        uri: resourceUri, mimeType: 'text/html;profile=mcp-app', text: expect.stringContaining('id="whoop-gauges"'),
        _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } },
      }])
      expect(resource.contents[0]).not.toHaveProperty('_meta.ui.permissions')
      expect(resource.contents[0]).toMatchObject({ text: expect.stringContaining('id="schedule-card"') })
      expect(resource.contents[0]).toMatchObject({ text: expect.stringContaining('id="check-in-answers"') })
      expect(JSON.stringify(resource.contents[0])).not.toMatch(/<form|ui\/message|save_socius_today_check_in|nutrition-log-meal/)
      expect(JSON.stringify(resource)).not.toContain(title)
      expect(JSON.stringify(resource)).not.toContain(owner)
      for (const uri of legacyResourceUris) {
        const legacy = await client.readResource({ uri })
        expect(legacy.contents).toEqual(resource.contents.map(content => ({ ...content, uri })))
      }
      await expect(client.readResource({ uri: 'ui://socius/other.html' })).rejects.toThrow()
      await expect(client.callTool(saveCall())).rejects.toMatchObject({ code: -32602 })

      const launch = await client.callTool(today({}))
      expect(launch.isError).not.toBe(true)
      expect(launch._meta?.today).toBeUndefined()
      expect(launch._meta?.activityEnabled).toBeUndefined()
      expect(JSON.stringify(launch)).not.toContain(title)
      expect(db.from).not.toHaveBeenCalled()
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('exposes the same-owner Activity tool and static resource only with the Activity flag', async () => {
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    vi.stubEnv('SOCIUS_MCP_ACTIVITY_UI_ENABLED', 'true')
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    const { client, db, writes } = await connect()
    try {
      const { tools } = await client.listTools()
      expect(tools.map(tool => tool.name)).toEqual(expect.arrayContaining([
        'create_workout', 'amend_workout', 'create_meal', 'amend_meal',
      ]))
      expect(tools).toContainEqual(expect.objectContaining({
        name: 'show_socius_activity', annotations: expect.objectContaining({ readOnlyHint: true }),
        _meta: expect.objectContaining({ ui: { resourceUri: activityUri, visibility: ['app', 'model'] } }),
      }))
      expect(tools).toContainEqual(expect.objectContaining({
        name: 'read_socius_nutrition', annotations: expect.objectContaining({ readOnlyHint: true }),
        _meta: expect.objectContaining({ ui: { visibility: ['app'] } }),
      }))
      expect(tools).toContainEqual(expect.objectContaining({
        name: 'read_socius_training_progress', annotations: expect.objectContaining({ readOnlyHint: true }),
        _meta: expect.objectContaining({ ui: { visibility: ['app'] } }),
      }))
      expect((await client.listResources()).resources.map(({ uri }) => uri)).toEqual([resourceUri, activityUri, draftUri])
      const resource = await client.readResource({ uri: activityUri })
      for (const uri of legacyActivityUris) {
        expect((await client.readResource({ uri })).contents).toEqual(resource.contents.map(content => ({ ...content, uri })))
      }
      expect(resource.contents).toMatchObject([{
        uri: activityUri, mimeType: 'text/html;profile=mcp-app',
        _meta: { 'openai/ui': { availableDisplayModes: ['inline'] } },
      }])
      expect(JSON.stringify(resource)).not.toContain(owner)
      expect(db.from).not.toHaveBeenCalled()
      const result = await client.callTool(today({ tzOffset: 360 }))
      expect(result._meta?.activityEnabled).toBe(true)
      expect(result._meta?.nutritionEnabled).toBe(true)
      expect(result._meta?.nutritionWritesEnabled).toBeUndefined()
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('announces an accepted midweek start without backfilling a completed day', async () => {
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    vi.setSystemTime('2026-12-22T17:00:00Z')
    const { client, rows, writes } = await connect(owner, data => {
      data.training_programs = []
      data.training_plan_versions = []
      data.prescribed_sessions = []
      data.workouts[0].workout_date = '2026-12-22'
      data.chat_training_weeks = [{
        revision: other, starts_on: '2026-12-21', version: 1, activated_at: null,
        basis: { basePlanId: null, effectiveFrom: '2026-12-23' },
        week: { title: 'Winter week', playbook: 'test', rationale: 'Easy week',
          days: Array.from({ length: 7 }, (_, i) => ({ date: '2026-12-' + (21 + i),
            kind: i < 2 ? 'prior' : 'rest', title: 'Off', minutes: 0, work: [], guidance: 'Take it easy.' })) },
      }]
    })
    const open = async () => (await client.callTool(today({ tzOffset: 360 })))._meta?.today
    try {
      expect(await open()).not.toHaveProperty('upcomingWeek')
      rows.chat_training_weeks[0].activated_at = '2026-12-22T16:00:00Z'
      expect(await open()).toMatchObject({ schedule: { status: 'none' }, sessions: [],
        upcomingWeek: { title: 'Winter week', effectiveFrom: '2026-12-23' },
        lastWorkout: { date: '2026-12-22' } })
      vi.setSystemTime('2026-12-23T17:00:00Z')
      const effective = await open()
      expect(effective).not.toHaveProperty('upcomingWeek')
      expect(effective).toMatchObject({ schedule: { status: 'rest', programTitle: 'Winter week' } })
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('keeps Nutrition available with no logging action when writes are disabled', async () => {
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    vi.stubEnv('SOCIUS_MCP_ACTIVITY_UI_ENABLED', 'true')
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'false')
    const { client, writes } = await connect()
    try {
      const result = await client.callTool(today({ tzOffset: 360 }))
      expect(result._meta?.nutritionEnabled).toBe(true)
      expect(result._meta?.nutritionWritesEnabled).toBeUndefined()
      expect((await client.listTools()).tools.map(tool => tool.name)).not.toContain('create_meal')
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('projects all saved workouts and recent improvements using the owner’s local month', async () => {
    vi.setSystemTime(new Date('2026-12-01T05:30:00Z'))
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    vi.stubEnv('SOCIUS_MCP_ACTIVITY_UI_ENABLED', 'true')
    const pr = (id: string, exercise: string, achieved_at: string, previous_value: number | null = 60) => ({
      id, exercise, achieved_at, pr_type: '3rm', value: '75', previous_value,
    })
    const { client, rows, writes, traces } = await connect(owner, data => {
      data.workouts = [
        ...Array.from({ length: 500 }, (_, index) => ({
          id: `history-${String(index).padStart(3, '0')}`, workout_date: '2026-10-20',
          blocks: [{ block_type: 'CARDIO' }], input_text: 'Private past workout text',
        })),
        { id: 'recent', workout_date: '2026-11-30', blocks: [{ block_type: 'STRENGTH' }, { block_type: 'EMOM' }] },
        { id: 'future', workout_date: '2026-12-01', blocks: [{ block_type: 'STRENGTH' }] },
      ]
      data.personal_records = [
        pr('recent-pr', 'Front squat', '2026-11-30T00:00:00.000Z'),
        pr('month-start', 'Strict press', '2026-11-01T00:00:00.000Z'),
        pr('baseline', 'First attempt', '2026-11-23T10:00:00Z', null),
        { ...pr('legacy', 'Legacy volume', '2026-11-30T00:00:00.000Z'), pr_type: 'volume' },
        ...Array.from({ length: 6 }, (_, index) => pr(`past-${index}`, `Older PR ${index}`, '2026-10-31T00:00:00.000Z')),
      ]
    })
    rows.workouts.push({ id: 'other-workout', user_id: other, workout_date: '2026-11-28', blocks: [{ block_type: 'CARDIO' }] })
    rows.personal_records.push({ ...pr('other-pr', 'Another athlete’s PR', '2026-11-30T12:00:00Z'), user_id: other })
    const progressCall = { name: 'read_socius_training_progress', arguments: { timezone: 'America/Chicago' } }
    try {
      await expect(client.callTool({ ...progressCall, arguments: { timezone: 'UTC', owner: other } }))
        .resolves.toMatchObject({ isError: true })
      await expect(client.callTool({ ...progressCall, arguments: { timezone: '+05:00' } }))
        .resolves.toMatchObject({ isError: true })
      expect(traces).toHaveLength(0)
      const result = await client.callTool(progressCall)
      const progress = result._meta?.progress
      expect(progress).toMatchObject({
        timezone: 'America/Chicago',
        workouts: { currentMonth: 'November 2026', monthToDate: 1, totalWorkouts: 502, strengthSessions: 2, metcons: 1, cardio: 500 },
        records: {
          monthCount: 2,
          entries: expect.arrayContaining([
            { exercise: 'Front squat', type: '3RM', value: '75 lbs', date: '2026-11-30' },
            { exercise: 'Strict press', type: '3RM', value: '75 lbs', date: '2026-11-01' },
          ]),
        },
      })
      expect(progress).toHaveProperty('records.entries.length', 5)
      expect(result.structuredContent).toBeUndefined()
      expect(JSON.stringify(result.content)).not.toContain('Front squat')
      expect(JSON.stringify(progress)).not.toMatch(/Another athlete|First attempt|Private past workout|recent-pr|Legacy volume/)
      expect(traces.map(trace => trace.table).sort()).toEqual(['personal_records', 'personal_records', 'workouts', 'workouts'])
      expect(traces.every(trace => trace.filters.some(([key, value]) => key === 'user_id' && value === owner))).toBe(true)
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('withholds training progress if a provider returns rows outside the queried owner', async () => {
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    vi.stubEnv('SOCIUS_MCP_ACTIVITY_UI_ENABLED', 'true')
    const { client, rows, writes } = await connect(owner, undefined, undefined, { foreignRows: true })
    rows.workouts.push({ id: 'other-workout', user_id: other, workout_date: localDate })
    rows.personal_records = [{ id: 'other-pr', user_id: other, exercise: 'Private exercise',
      pr_type: '3rm', value: 70, previous_value: 60, achieved_at: '2026-10-18T10:00:00Z' }]
    try {
      const result = await client.callTool({ name: 'read_socius_training_progress', arguments: { timezone: 'America/Chicago' } })
      expect(result._meta?.progress).toMatchObject({ workouts: null, records: { entries: null, monthCount: null } })
      expect(JSON.stringify(result)).not.toContain('Private exercise')
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('returns the daily and local week-to-date Nutrition views through the owner-only app tool', async () => {
    vi.setSystemTime(new Date('2026-11-25T18:00:00Z'))
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    vi.stubEnv('SOCIUS_MCP_ACTIVITY_UI_ENABLED', 'true')
    const meal = (id: string, date: string, protein: number) => ({
      id, user_id: owner, meal_timestamp: date, total_protein: protein, total_carbs: 50, total_fat: 20, total_calories: 800,
    })
    const { client, writes, rows, traces } = await connect(owner, data => {
      data.daily_targets = [{
        target_protein: 200, target_carbs: 250, target_fat: 70, target_calories: 2430, tolerance_pct: 5,
      }]
      data.body_composition_measurements = [
        { id: 'private-composition-id', measured_on: '2026-11-24', created_at: '2026-11-24T17:00:00.000Z',
          weight_kg: 80.77, body_fat_percent: 18.95 },
      ]
      data.whoop_cycles = [
        { cycle_id: '812447', kilojoules: 8288.297, provider_score_state: 'SCORED',
          timing_mapping_version: 'whoop_timing_owner_v1', provider_timezone_offset: '-06:00',
          provider_interval_start: '2026-11-24T11:00:00.000Z', provider_interval_end: '2026-11-25T11:00:00.000Z',
          provider_updated_at: '2026-11-25T12:00:00.000Z' },
      ]
      data.meals = [
        meal('sunday', '2026-11-23T05:59:59.999Z', 500),
        meal('monday', '2026-11-23T06:00:00.000Z', 200),
        meal('wednesday', '2026-11-25T15:00:00.000Z', 250),
        meal('thursday', '2026-11-26T06:00:00.000Z', 500),
      ]
    })
    rows.meals.push({ ...meal('other-athlete', '2026-11-25T15:00:00.000Z', 900), user_id: other })
    const readNutrition = { name: 'read_socius_nutrition', arguments: { timezone: 'America/Chicago' } }
    try {
      const response = await client.callTool(readNutrition)
      expect(response.isError).not.toBe(true)
      expect(response._meta).toMatchObject({ nutrition: {
        date: '2026-11-25', totals: { protein: 250 }, targets: { protein: 200 },
        measurement: { status: 'available', measuredOn: '2026-11-24', weightKg: 80.77, bodyFatPercent: 18.95 },
        whoopCycle: { status: 'closed', estimatedKcal: 1981, stale: false },
        weekToDate: { startDate: '2026-11-23', endDate: '2026-11-25', days: 3, loggedDays: 2,
          mealStatus: 'available', totals: { protein: 450, carbs: 100, fat: 40, calories: 1600 },
          targetStatus: 'available', targets: { protein: 600, carbs: 750, fat: 210, calories: 7290 } },
      } })
      expect(JSON.stringify(response.content)).not.toMatch(/450|1981|80.77|18.95/)
      expect(JSON.stringify(response._meta)).not.toMatch(/private-composition-id|812447|8288.297/)
      expect(response.structuredContent).toBeUndefined()
      expect(JSON.stringify(response._meta)).not.toContain(owner)
      rows.meals[1].total_protein = 225
      expect((await client.callTool(readNutrition))._meta).toMatchObject({ nutrition: {
        totals: { protein: 250 }, weekToDate: { totals: { protein: 475 } },
      } })
      expect(traces.every(trace => trace.filters.some(([key, value]) => key === 'user_id' && value === owner))).toBe(true)
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('hydrates the widget with narrow saved facts for the browser-local date and keeps the model-visible result generic', async () => {
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    const name = 'Barbell floor press'
    const dose = { reps: 5, load: { value: 95, unit: 'lb' } }
    const grouped = { name, measurements: ['3 sets × 5 reps at 95 lb', '1 set × 3 reps at 95 lb'] }
    const { client, db, traces, writes, session } = await connect(owner, rows => {
      rows.workouts[0].blocks = [
        { movements: [{ name, sets: 1, reps: 5, load: 95, unit: 'lb' }] },
        { segments: [
          { rounds: 2, events: [{ movement_name: name, performed: { sets: [dose, dose] } }] },
          { events: [{ movement_name: name, performed: { ...dose, sets: 1, reps: 3 } }] },
        ] },
      ]
    })
    try {
      for (const args of [{ tzOffset: 360, user_id: other }, { tzOffset: 841 }, { tzOffset: '360' }]) {
        const result = await client.callTool(today(args))
        expect(result.isError).toBe(true)
        expect(result._meta?.today).toBeUndefined()
      }
      expect(db.from).not.toHaveBeenCalled()

      const result = await client.callTool(today({ tzOffset: 360 }))
      expect(result.isError).not.toBe(true)
      const dashboard = result._meta?.today as { workoutRecoveryKey?: string } | undefined
      expect(dashboard).toMatchObject({
        date: '2026-10-18', readAt: now, sessionStatus: expect.any(String),
        sessions: [expect.objectContaining({ title })],
        workoutRecommendation: { source: 'accepted_plan', status: 'planned', title },
        lastWorkout: {
          date: '2026-10-18', sessionRpe: 7.5,
          movements: [grouped],
        },
        workoutRecoveryKey: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
        recentStatus: expect.any(String), recentWork: [{ ...grouped, date: localDate }],
        recovery: { status: 'unverified', lastSyncAt: '2026-10-18T11:00:00.000Z', storedDate: '2026-10-18',
          recoveryScore: 71, sleepPerformance: 82, strainScore: 3, strainStatus: 'stored', strainStoredDate: '2026-10-18' },
      })
      expect(JSON.stringify(dashboard)).toContain('Barbell floor press')
      expect(JSON.stringify(dashboard)).not.toContain('private workout')
      expect(JSON.stringify(dashboard)).not.toContain('token-id-only')
      expect(JSON.stringify(dashboard)).not.toContain('owner-saved-workout')
      expect(JSON.stringify(dashboard)).not.toContain(owner)
      expect(dashboard).not.toHaveProperty('assessmentGuidance')
      expect(JSON.stringify({ content: result.content, structuredContent: result.structuredContent })).not.toMatch(/Saved easy session|Barbell floor press/)
      expect(JSON.stringify({ content: result.content, structuredContent: result.structuredContent })).not.toContain(dashboard?.workoutRecoveryKey)
      expect(traces.length).toBeGreaterThan(0)
      expect(traces.every(trace => trace.filters.some(([key, value]) => key === 'user_id' && value === owner))).toBe(true)

      session.active = false
      const reads = traces.length
      await expect(client.callTool(today({ tzOffset: 360 }))).rejects.toThrow()
      expect(traces).toHaveLength(reads)
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('refreshes only saved WHOOP metrics with owner-scoped reads and private output', async () => {
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    const { client, traces, writes } = await connect(owner, scoredRows)
    try {
      for (const args of [{ whoopOnly: true }, { tzOffset: 360, whoopOnly: false },
        { tzOffset: 360, whoopOnly: true, sessionDraftOnly: true }]) {
        const rejected = await client.callTool(today(args))
        expect(rejected.isError).toBe(true)
      }
      expect(traces).toHaveLength(0)

      const result = await client.callTool(today({ tzOffset: 360, whoopOnly: true }))
      expect(result.isError).not.toBe(true)
      expect(result._meta?.today).toEqual({ date: localDate, recovery: expect.objectContaining({
        status: 'fresh', currentForLocalDate: localDate, recoveryScore: 71, sleepPerformance: 82, strainScore: 3,
      }) })
      expect(result.content).toEqual([{ type: 'text', text: 'SociusFit Today opened.' }])
      expect(result.structuredContent).toBeUndefined()
      expect(traces.map(trace => trace.table).sort()).toEqual([
        'whoop_cycles', 'whoop_recovery', 'whoop_sleep', 'whoop_sync_status', 'whoop_tokens',
      ])
      expect(traces.every(trace => trace.filters.some(([key, value]) => key === 'user_id' && value === owner))).toBe(true)
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('retires check-in previews and keeps Today hydration factual', async () => {
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    const { client, db, traces, writes } = await connect(owner, data => {
      data.whoop_recovery[0].recovery_score = 12
    })
    try {
      for (const args of [{ checkIn: typical }, { tzOffset: 360, checkIn: answers }]) {
        const result = await client.callTool(today(args))
        expect(result.isError).toBe(true)
        expect(result._meta?.today).toBeUndefined()
        expect(result.content).toEqual([{ type: 'text', text: 'Reopen Today to view your saved check-in.' }])
      }
      expect(db.from).not.toHaveBeenCalled()

      const initial = await client.callTool(today({ tzOffset: 360 }))
      expect(initial._meta?.today).toMatchObject({ checkIn: { status: 'missing' },
        sessions: [expect.objectContaining({ title, status: 'planned' })],
        recovery: { recoveryScore: 12, status: 'unverified' } })
      expect(initial._meta?.today).not.toHaveProperty('assessmentGuidance')
      expect(initial.content).toEqual([{ type: 'text', text: 'SociusFit Today opened.' }])
      expect(initial.structuredContent).toBeUndefined()
      const cached = await client.callTool(today({ tzOffset: 360, checkIn: typical }))
      expect(cached._meta?.today).toMatchObject({ checkIn: { status: 'missing' }, assessmentGuidance: {
        title: 'Check in through chat', summary: expect.stringContaining('Alfred or ChatGPT'), actions: [], reasons: [],
      } })
      expect(traces.every(trace => trace.filters.some(([key, value]) => key === 'user_id' && value === owner))).toBe(true)
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('returns the matching check-in revision only in private Today metadata', async () => {
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    const revision = '10000000-0000-4000-8000-000000000007'
    const checkIns = checkInStorage([{ user_id: owner, local_date: localDate, ...storedRatings, check_in_revision: revision }])
    const { client } = await connect(owner, undefined, checkIns)
    try {
      const saved = await client.callTool(saveCall())
      expect(saved._meta?.savedCheckIn).toEqual({ date: localDate, checkIn: answers, revision })
      expect(JSON.stringify(saved.content)).not.toContain(revision)
      const readBack = await client.callTool(today({ tzOffset: 360 }))
      expect(readBack._meta?.today).toMatchObject({ assessment: { revision, checkIn: answers } })
      expect(JSON.stringify(readBack.content)).not.toContain(revision)
    } finally { await client.close() }
  })

  it('keeps the current schedule usable when unrelated coaching data exceeds the chat budget', async () => {
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    const { client } = await connect(owner, rows => {
      rows.user_profiles[0].fitness_goals = 'private'.repeat(20_000)
    })
    try {
      const chat = await client.callTool({ name: 'get_coaching_context', arguments: { tzOffset: 360, days: 7 } })
      expect(chat.isError).toBe(true)
      expect(JSON.stringify(chat.content)).toContain('exceeds the bounded response budget')
      const dashboard = await client.callTool(today({ tzOffset: 360 }))
      expect(dashboard._meta?.today).toMatchObject({
        schedule: { status: 'planned', programTitle: 'Saved program' }, sessions: [{ title }],
      })
      expect(JSON.stringify(dashboard)).not.toContain('privateprivate')
    } finally { await client.close() }
  })

  it.each(['linked', 'wrong date', 'duplicate link', 'incomplete'] as const)(
    'projects only the verified active week and owner workout links (%s)', async scenario => {
      vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
      const { plan, intent } = reviewedRollingWeek('2026-10-12')
      const first = plan.scheduledSessions[0]
      const { client, writes } = await connect(owner, rows => {
        Object.assign(rows.training_plan_versions[0], {
          intent, plan_mode: 'rolling_weekly', window_start: plan.windowStart, window_end: plan.windowEnd,
          input_snapshot: { reviewedExecutionStorage: 'reviewed_execution_slots_v1' },
        })
        rows.workouts[0].workout_date = scenario === 'wrong date' ? localDate : first.scheduledDate
        rows.coach_effective_prescribed_sessions = plan.scheduledSessions.map((session, index) => {
          const completed = index === 0 || (index === 1 && scenario === 'duplicate link')
          return {
            id: 'effective-' + index, program_id: 'program-one', plan_version_id: 'accepted-one',
            execution_plan_version_id: 'accepted-one', week_number: 1, session_index: index + 1,
            scheduled_date: session.scheduledDate, prescription: session.prescription,
            status: completed ? 'completed' : 'planned', completed_workout_id: completed ? rows.workouts[0].id : null,
            completion_contract_version: completed ? 3 : null, has_reports: completed,
          }
        })
        if (scenario === 'incomplete') rows.coach_effective_prescribed_sessions.pop()
      })
      try {
        const result = await client.callTool(today({ tzOffset: 360 }))
        const week = (result._meta?.today as { currentWeek: {
          days: Array<{ date: string; status: string; details: string[] }>
        } }).currentWeek
        if (scenario === 'incomplete') {
          expect(week).toEqual({ status: 'unavailable' })
        } else {
          expect(week).toMatchObject({ status: 'accepted', startsOn: '2026-10-12', endsOn: localDate })
          expect(week.days.map(day => day.date)).toEqual([12, 13, 14, 15, 16, 17, 18].map(day => '2026-10-' + day))
          const sessions = week.days.filter(day => day.status !== 'rest')
          expect(sessions.map(day => day.date)).toEqual(plan.scheduledSessions.map(slot => slot.scheduledDate).sort())
          const linked = sessions.find(day => day.date === first.scheduledDate)!
          expect(linked.status).toBe(scenario === 'linked' ? 'completed' : 'unverified')
          expect(linked.details.length).toBeGreaterThan(0)
          expect(sessions.filter(day => day.status === 'completed')).toHaveLength(scenario === 'linked' ? 1 : 0)
          expect(week.days.at(-1)).toEqual({ date: localDate, status: 'rest' })
          expect(JSON.stringify(week)).not.toMatch(/owner-saved-workout|effective-|accepted-one|program-one/)
        }
        expect(JSON.stringify(result.content)).not.toContain('currentWeek')
        expect(writes).not.toHaveBeenCalled()
      } finally { await client.close() }
    },
  )

  it.each(['historical', 'missing', 'dangling', 'unavailable', 'completed', 'wrong link', 'unfinished'] as const)(
    'shows the verified schedule for %s evidence', async scenario => {
      vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
      const { client, writes } = await connect(owner, rows => {
        if (scenario === 'historical') {
          Object.assign(rows.training_plan_versions[0], { window_start: '2026-09-14', window_end: '2026-09-20' })
          Object.assign(rows.prescribed_sessions[0], { scheduled_date: '2026-09-16', prescription: { title: 'September only' } })
        } else if (scenario === 'missing') rows.training_programs = []
        else if (scenario === 'dangling') rows.training_plan_versions = []
        else if (scenario !== 'unavailable') {
          Object.assign(rows.prescribed_sessions[0], {
            status: 'completed', completed_workout_id: scenario === 'wrong link' ? 'unknown' : rows.workouts[0].id,
          })
          if (scenario === 'unfinished') rows.workouts[0].execution_status = 'in_progress'
        }
      }, undefined, scenario === 'unavailable' ? { failTable: 'prescribed_sessions' } : undefined)
      try {
        const result = await client.callTool(today({ tzOffset: 360 }))
        const status = scenario === 'historical' || scenario === 'missing' ? 'none'
          : scenario === 'dangling' ? 'unavailable'
          : scenario === 'wrong link' || scenario === 'unfinished' ? 'unverified' : scenario
        expect(result._meta?.today).toMatchObject({ schedule: { status } })
        expect(result._meta?.today).toMatchObject({ currentWeek: { status: status === 'none' ? 'none' : 'unavailable' } })
        if (status === 'unverified') expect(result._meta?.today).toMatchObject({ sessions: [{ status: 'unverified' }] })
        expect(JSON.stringify(result)).not.toMatch(/September only|owner-saved-workout/)
        expect(writes).not.toHaveBeenCalled()
      } finally { await client.close() }
    },
  )

  it('loads an unscheduled day without turning it into a second recommendation path', async () => {
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    const { client, writes } = await connect(owner, rows => {
      rows.prescribed_sessions = []
      rows.workouts = []
      rows.whoop_tokens = []
    })
    try {
      const result = await client.callTool(today({ tzOffset: 360 }))
      expect(result._meta?.today).toMatchObject({ schedule: { status: 'unavailable' }, sessions: [], recovery: { status: 'disconnected' } })
      expect(result._meta?.today).not.toHaveProperty('assessmentGuidance')
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('offers the morning check-in to chat before it has any ratings, without reading or saving data', async () => {
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    const checkIns = checkInStorage()
    const { client, db, writes } = await connect(owner, undefined, checkIns)
    try {
      const { tools } = await client.listTools()
      const start = tools.find(tool => tool.name === startName)
      expect(start).toMatchObject({
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true, destructiveHint: false },
        _meta: { ui: { visibility: ['model'] } },
      })
      expect(start?._meta?.ui).not.toHaveProperty('resourceUri')
      expect(client.getInstructions()).toContain('Ask only for missing ratings')
      expect(client.getInstructions()).toContain('Never infer ratings')
      expect(tools.find(tool => tool.name === today({}).name)?._meta?.ui).toMatchObject({ visibility: ['app'] })
      expect(client.getInstructions()).toContain('call ' + startName + ' with no arguments')
      const result = await client.callTool({ name: startName, arguments: {} })
      expect(result.isError).not.toBe(true)
      expect(result.structuredContent).toEqual({
        fields: ['stress', 'fatigue', 'sleep', 'soreness', 'motivation'],
        scale: expect.stringContaining('1 (worst) to 5 (best)'),
        saved: false,
      })
      expect(result.content).toEqual([{ type: 'text', text: expect.stringContaining('very low stress, fatigue and soreness') }])
      expect(JSON.stringify(result.content)).not.toMatch(/form|open Today/i)
      const resource = await client.readResource({ uri: resourceUri })
      expect(resource.contents[0]).toMatchObject({ text: expect.stringContaining('id="check-in-answers"') })
      expect(JSON.stringify(resource.contents[0])).not.toMatch(/<form|ui\/message|save_socius_today_check_in|nutrition-log-meal/)
      for (const args of [{ checkIn: answers }, { tzOffset: 360 }, { user_id: other }]) {
        const rejected = await client.callTool({ name: startName, arguments: args })
        expect(rejected.isError).toBe(true)
      }
      expect(db.from).not.toHaveBeenCalled()
      expect(checkIns.upsert).not.toHaveBeenCalled()
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('keeps the same local-day answers across Today, a fresh chat, and a same-day correction', async () => {
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    const foreign = { user_id: other, local_date: localDate, ...legacyAnswers, stress: 'higher' }
    const checkIns = checkInStorage([foreign])
    const { client, openClient, traces, writes } = await connect(owner, data => {
      data.workouts[0].workout_date = '2026-10-17'
    }, checkIns)
    try {
      const { tools } = await client.listTools()
      expect(tools).toContainEqual(expect.objectContaining({
        name: saveName, annotations: expect.objectContaining({ readOnlyHint: false }),
        _meta: expect.objectContaining({ ui: expect.objectContaining({ visibility: ['model'] }) }),
      }))
      const initial = await client.callTool(today({ tzOffset: 360 }))
      expect(initial._meta).toMatchObject({ checkInEnabled: true, today: {
        date: localDate, assessment: { status: 'missing' }, checkIn: { status: 'missing' },
      } })
      expect(checkIns.upsert).not.toHaveBeenCalled()

      const saved = await client.callTool(saveCall())
      expect(saved.isError).not.toBe(true)
      expect(saved.content).toEqual([{ type: 'text', text: 'Check-in saved for 2026-10-18.' }])
      expect(saved._meta?.savedCheckIn).toEqual({ date: localDate, checkIn: answers })
      expect(saved.structuredContent).toBeUndefined()
      expect(JSON.stringify(saved.content)).not.toMatch(/soreness|motivation|10000000-0000/)
      expect(checkIns.upsert).toHaveBeenCalledTimes(1)
      expect(checkIns.upsert).toHaveBeenCalledWith({ user_id: owner, local_date: localDate, ...storedRatings }, { onConflict: 'user_id,local_date' })

      const fresh = await openClient()
      try {
        const hydrated = await fresh.callTool(today({ tzOffset: 360 }))
        expect(hydrated._meta?.today).toMatchObject({
          date: localDate, assessment: { status: 'saved', scale: '1-to-5', checkIn: answers },
          checkIn: { status: 'saved', checkIn: shadows },
          assessmentGuidance: { title: 'Check-in saved', summary: 'In SociusFit chat, ask “Draft today’s session”.', reasons: [], actions: [] },
        })
        const chatCall = { name: 'get_coaching_context', arguments: { tzOffset: 360 } }
        const context = await fresh.callTool(chatCall)
        expect(context.structuredContent).toMatchObject({ context: { localDate,
          dailyCheckIn: { status: 'saved', scale: '1-to-5', checkIn: answers },
        } })
        expect(context.structuredContent).not.toHaveProperty('context.assessmentGuidance')
        expect(JSON.stringify(context.structuredContent)).not.toContain(other)
        const legacyPreview = await fresh.callTool(today({ tzOffset: 360, checkIn: typical }))
        expect(legacyPreview._meta?.today).toMatchObject({ checkIn: { status: 'saved', checkIn: shadows },
          assessmentGuidance: { title: 'Check in through chat', reasons: [], actions: [] } })
        expect(checkIns.upsert).toHaveBeenCalledTimes(1)

        const correction = { ...answers, soreness: 2 }
        const corrected = await fresh.callTool(saveCall({ checkIn: correction }))
        expect(corrected._meta?.savedCheckIn).toEqual({ date: localDate, checkIn: correction })
        expect(checkIns.storage.records).toEqual([foreign, { user_id: owner, local_date: localDate, ...storedRatings, soreness_rating: 2 }])
        const readBack = await client.callTool(today({ tzOffset: 360 }))
        expect(readBack._meta?.today).toMatchObject({ assessment: { scale: '1-to-5', checkIn: correction },
          checkIn: { checkIn: shadows }, assessmentGuidance: { title: 'Check-in saved' },
        })
        const contextAfterCorrection = await fresh.callTool(chatCall)
        expect(contextAfterCorrection.structuredContent).toMatchObject({ context: { dailyCheckIn: { checkIn: correction } } })
        expect(contextAfterCorrection.structuredContent).not.toHaveProperty('context.assessmentGuidance')

        vi.setSystemTime('2026-10-19T06:00:00.000Z')
        const nextDay = await fresh.callTool(today({ tzOffset: 360 }))
        expect(nextDay._meta?.today).toMatchObject({ date: '2026-10-19', checkIn: { status: 'missing' } })
        expect(nextDay._meta?.today).not.toHaveProperty('assessmentGuidance')
        const nextDayChat = await fresh.callTool(chatCall)
        expect(nextDayChat.structuredContent).toMatchObject({ context: { localDate: '2026-10-19', dailyCheckIn: { status: 'missing' } } })
        const lateSave = await fresh.callTool(saveCall())
        expect(lateSave.isError).toBe(true)
        expect(lateSave._meta?.savedCheckIn).toBeUndefined()
        expect(checkIns.upsert).toHaveBeenCalledTimes(2)
      } finally { await fresh.close() }

      const readTraces = traces.filter(trace => trace.table === checkInTable && trace.columns)
      expect(readTraces.length).toBeGreaterThan(0)
      expect(readTraces.every(trace => trace.filters.some(([key, value]) => key === 'user_id' && value === owner)
        && trace.filters.some(([key]) => key === 'local_date'))).toBe(true)
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('hides and rejects the save tool for a valid non-pilot account even when other writes are enabled', async () => {
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    const checkIns = checkInStorage([{ user_id: owner, local_date: localDate, ...legacyAnswers }])
    const { client, writes } = await connect(other, undefined, checkIns)
    try {
      const { tools } = await client.listTools()
      expect(tools.map(tool => tool.name)).toContain('create_meal')
      expect(tools.map(tool => tool.name)).not.toContain(startName)
      await expect(client.callTool({ name: startName, arguments: {} })).rejects.toMatchObject({ code: -32602 })
      expect(tools.map(tool => tool.name)).not.toContain(saveName)
      await expect(client.callTool(saveCall())).rejects.toMatchObject({ code: -32602 })
      const context = await client.callTool({ name: 'get_coaching_context', arguments: { tzOffset: 360 } })
      expect(context.structuredContent).toMatchObject({ context: { dailyCheckIn: { status: 'missing' } } })
      expect(checkIns.upsert).not.toHaveBeenCalled()
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('reads exact historical relative answers and accepts an explicit cached-widget correction', async () => {
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    const checkIns = checkInStorage([{ user_id: owner, local_date: localDate, ...legacyAnswers }])
    const { client } = await connect(owner, undefined, checkIns)
    try {
      const before = await client.callTool(today({ tzOffset: 360 }))
      expect(before._meta?.today).toMatchObject({
        assessment: { status: 'saved', scale: 'relative-to-usual', checkIn: legacyAnswers },
        checkIn: { status: 'saved', checkIn: legacyAnswers },
      })
      const newSave = await client.callTool(saveCall())
      expect(newSave._meta?.savedCheckIn).toEqual({ date: localDate, checkIn: answers })
      const sameLegacySave = await client.callTool(saveCall({ checkIn: shadows }))
      expect(sameLegacySave._meta?.savedCheckIn).toEqual({ date: localDate, checkIn: shadows })
      const precise = await client.callTool(today({ tzOffset: 360 }))
      expect(precise._meta?.today).toMatchObject({ assessment: { status: 'saved', scale: '1-to-5', checkIn: answers } })
      const oldSave = await client.callTool(saveCall({ checkIn: legacyAnswers }))
      expect(oldSave._meta?.savedCheckIn).toEqual({ date: localDate, checkIn: legacyAnswers })
      const after = await client.callTool(today({ tzOffset: 360 }))
      expect(after._meta?.today).toMatchObject({
        assessment: { status: 'saved', scale: 'relative-to-usual', checkIn: legacyAnswers },
        checkIn: { status: 'saved', checkIn: legacyAnswers },
      })
      expect(checkIns.storage.records).toHaveLength(1)
    } finally { await client.close() }
  })

  it.each([
    { action: 'recover', expected: 'Review before training' },
    { action: 'unknown', expected: 'Training safety status unavailable' },
  ])('keeps an old widget handoff consistent with the $action safety state', async ({ action, expected }) => {
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    const checkIns = checkInStorage([{ user_id: owner, local_date: localDate, ...storedRatings }])
    const { client, writes } = await connect(owner, rows => {
      rows.coach_weekly_reviews = [{ id: 'review', program_id: 'program-one', base_plan_version_id: 'accepted-one',
        review_revision: 1, action, created_at: '2026-10-18T10:00:00.000Z' }]
    }, checkIns)
    try {
      const response = await client.callTool(today({ tzOffset: 360 }))
      expect(response._meta?.today).toMatchObject({
        workoutRecommendation: { reviewBeforeTraining: true, title: expected },
        assessmentGuidance: { title: expected, actions: [], reasons: [] },
      })
      expect(JSON.stringify(response._meta?.today)).not.toContain('Draft today’s session')
      expect(writes).not.toHaveBeenCalled()
      expect(checkIns.upsert).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('rejects invalid input and a mismatched authenticated subject before writing', async () => {
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    const checkIns = checkInStorage()
    const { client, session, writes, db } = await connect(owner, undefined, checkIns)
    try {
      for (const invalid of [
        { user_id: other }, { date: '2026-10-19' }, { date: '2026-10-17' }, { date: '2026-02-30' },
        { tzOffset: 841 }, { tzOffset: '360' }, { checkIn: typical }, { checkIn: { ...answers, soreness: 'bad' } },
        { checkIn: { ...answers, stress: 0 } }, { checkIn: { ...answers, sleep: 6 } },
        { checkIn: { ...answers, fatigue: 4.5 } }, { checkIn: { ...answers, motivation: '5' } },
        { checkIn: { ...answers, user_id: other } },
      ]) {
        const rejected = await client.callTool(saveCall(invalid))
        expect(rejected.isError).toBe(true)
        expect(rejected._meta?.savedCheckIn).toBeUndefined()
      }
      session.authSubject = other
      await expect(client.callTool(saveCall())).rejects.toThrow()
      expect(db.from).not.toHaveBeenCalled()
      expect(checkIns.upsert).not.toHaveBeenCalled()
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it.each(['database', 'value', 'owner', 'date'] as const)('withholds a save receipt on a %s acknowledgement failure', async failure => {
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    const checkIns = checkInStorage()
    checkIns.storage.failure = failure
    const { client, writes } = await connect(owner, undefined, checkIns)
    try {
      const result = await client.callTool(saveCall())
      expect(result.isError).toBe(true)
      expect(result._meta?.savedCheckIn).toBeUndefined()
      expect(JSON.stringify(result.content)).toContain('Read the saved answers in Today before retrying.')
      expect(JSON.stringify(result.content)).not.toContain('private check-in storage detail')
      const reread = await client.callTool(today({ tzOffset: 360 }))
      expect(reread._meta?.today).toMatchObject({ assessment: failure === 'database'
        ? { status: 'missing' }
        : { status: 'saved', scale: '1-to-5', checkIn: answers } })
      expect(checkIns.upsert).toHaveBeenCalledTimes(1)
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })
})
