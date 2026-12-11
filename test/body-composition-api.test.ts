import { AuthSessionMissingError, createClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GET, PATCH, POST } from '@/app/api/body-composition/route'
import { createServerClient } from '@/app/lib/auth/supabase-server'
import type { BodyCompositionHistory } from '@/app/lib/body-composition/trends'

vi.mock('@/app/lib/auth/supabase-server', () => ({ createServerClient: vi.fn() }))

const owner = '11111111-1111-4111-8111-111111111111'
const otherOwner = '22222222-2222-4222-8222-222222222222'
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const anotherId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const base = 'http://localhost/api/body-composition'
const query = '?days=30&endDate=2026-03-08&timezone=America%2FChicago'
const input = { id, measuredOn: '2026-03-08', weightKg: 91.12342, bodyFatPercent: 19.247, timezone: 'America/Chicago' }
const createdAt = '2026-03-09T04:15:00.021123+00:00'
const row = {
  id, user_id: owner, measured_on: input.measuredOn,
  weight_kg: '91.123', body_fat_percent: '19.25', created_at: createdAt
}
const writeRow = { ...row, nutrition_revision: id, measured_timezone: input.timezone, weight_input_unit: null }
const entry = { id, measuredOn: input.measuredOn, weightKg: 91.123, bodyFatPercent: 19.25, createdAt }
const expected = { measuredOn: entry.measuredOn, weightKg: entry.weightKg, bodyFatPercent: entry.bodyFatPercent }

function json(data: unknown, status = 200, range?: string) {
  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (range) headers.set('Content-Range', range)
  return new Response(JSON.stringify(data), { status, headers })
}

function client(respond: (url: URL, request: RequestInit) => Response, userId: string | null = owner) {
  const fetch = vi.fn<typeof globalThis.fetch>(async (resource, request) =>
    respond(new URL(resource instanceof Request ? resource.url : resource.toString()), request ?? {}))
  const db = createClient('https://socius.invalid', 'fixture-key', { global: { fetch } })
  vi.spyOn(db.auth, 'getUser').mockResolvedValue(userId
    ? { data: { user: { id: userId, app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '' } }, error: null }
    : { data: { user: null }, error: new AuthSessionMissingError() })
  vi.mocked(createServerClient).mockResolvedValue(db)
  return fetch
}

function read(search = query, ownerId: string | null = owner) {
  return new Request(base + search, { headers: ownerId === null ? {} : { 'X-Expected-User-Id': ownerId } })
}

function write(method: 'POST' | 'PATCH', body: unknown = input, overrides: Record<string, string> = {}) {
  return new Request(base, {
    method, body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'X-Expected-User-Id': owner, ...overrides }
  })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-03-09T04:30:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('requires session authentication for reads and writes before querying data', async () => {
  const fetch = client(() => json({}), null)
  for (const result of [await GET(read()), await POST(write('POST')), await PATCH(write('PATCH'))]) {
    expect(result.status).toBe(401)
    expect(result.headers.get('cache-control')).toBe('private, no-store')
  }
  expect(fetch.mock.calls).toHaveLength(0)
})

it('requires the expected account, valid write origin, and JSON content before measurement queries', async () => {
  const fetch = client(() => json({}))
  expect((await GET(read(query, null))).status).toBe(409)
  expect((await GET(read(query, otherOwner))).status).toBe(409)
  const body = JSON.stringify(input)
  expect((await POST(new Request(base, { method: 'POST', body, headers: { 'Content-Type': 'application/json' } }))).status)
    .toBe(409)
  expect((await POST(write('POST', input, { 'X-Expected-User-Id': otherOwner }))).status).toBe(409)
  expect((await PATCH(write('PATCH', { ...input, expected }, { 'X-Expected-User-Id': otherOwner }))).status).toBe(409)
  expect((await POST(write('POST', input, { Origin: 'https://another.invalid' }))).status).toBe(403)
  expect((await PATCH(write('PATCH', { ...input, expected }, { 'Content-Type': 'text/plain' }))).status).toBe(415)
  expect((await PATCH(write('PATCH', input, { Origin: 'http://localhost' }))).status).toBe(400)
  expect(fetch.mock.calls).toHaveLength(0)
})

it('rejects non-civil and future dates, invalid zones, duplicate range keys, and invalid measurement fields', async () => {
  const fetch = client(() => json({}))
  for (const search of ['', query + '&days=90', query.replace('30', '29'),
    query.replace('03-08', '02-30'), query.replace('03-08', '03-09'),
    query.replace('America%2FChicago', '%2B03%3A00')]) {
    expect((await GET(read(search))).status).toBe(400)
  }
  for (const values of [{ id: 'untrusted' }, { measuredOn: '2026-03-09' }, { measuredOn: '2026-02-30' },
    { timezone: 'Invalid/Zone' }, { weightKg: null }, { weightKg: 500.1 }, { bodyFatPercent: 0.001 },
    { bodyFatPercent: 99.999 }, { bodyFatPercent: '19' }, { userId: otherOwner }]) {
    expect((await POST(write('POST', { ...input, ...values }))).status).toBe(400)
  }
  expect(fetch.mock.calls).toHaveLength(0)
})

it('returns sorted observations and saved-calorie coverage across a named-zone DST change', async () => {
  const calls = new Map<string, URLSearchParams>()
  const meal = (id: string, meal_timestamp: string, total_calories: string, needs_review = false) =>
    ({ user_id: owner, id, meal_timestamp, total_calories, needs_review })
  client(url => {
    const table = url.pathname.split('/').at(-1)!
    calls.set(table, url.searchParams)
    if (table === 'body_composition_measurements') {
      return json([row, { ...row, id: anotherId, created_at: '2026-03-09T04:14:00+00:00' }], 200, '0-1/2')
    }
    if (table === 'whoop_cycles') {
      const cycle = {
        user_id: owner, cycle_id: '12', kilojoules: '8288.297', provider_timezone_offset: '-06:00',
        provider_interval_start: '2026-03-08T04:00:00Z', provider_interval_end: '2026-03-09T03:00:00Z',
        provider_updated_at: '2026-03-09T03:00:01Z', provider_score_state: 'SCORED',
        timing_mapping_version: 'whoop_timing_owner_v1',
      }
      return json([
        cycle,
        { ...cycle, cycle_id: '13', kilojoules: 418.4, provider_interval_start: cycle.provider_interval_end, provider_interval_end: null },
        { ...cycle, cycle_id: '14', kilojoules: null, provider_interval_start: '2026-03-09T03:10:00Z',
          provider_updated_at: '2026-03-09T03:15:00Z', provider_interval_end: null, provider_score_state: 'PENDING_SCORE' },
      ], 200, '0-2/3')
    }
    if (table === 'meals') {
      return json([
        meal('a', '2026-03-08T05:59:00Z', '0'),
        meal('b', '2026-03-08T06:00:00Z', '280.25'),
        meal('c', '2026-03-09T04:59:00Z', '900', true)
      ], 200, '0-2/3')
    }
    return json([{ user_id: owner, target_protein: 155, target_carbs: 200, target_fat: 70,
      target_calories: 2050, tolerance_pct: '0' }])
  })
  const result = await GET(read())
  expect(result.status).toBe(200)
  const history: BodyCompositionHistory = await result.json()
  expect(history.entries.map(item => item.id)).toEqual([id, anotherId])
  expect(history.entries[0]).toEqual(entry)
  expect(history.days).toHaveLength(30)
  expect(history.days[0]).toEqual({ date: '2026-02-07', calories: null, status: 'no_records' })
  expect(history.days.slice(-2)).toEqual([
    { date: '2026-03-07', calories: 0, status: 'logged' },
    { date: '2026-03-08', calories: 280.25, status: 'partial' }
  ])
  expect(history.target).toEqual({ status: 'available', calories: 2050, tolerancePct: 0 })
  expect(history.whoopEnergy).toMatchObject({
    status: 'available', observedCycles: 3, scoredClosedCycles: 1, deviceCoverage: 'unknown', intakeAlignment: 'unverified',
    cycles: [
      { cycleId: '12', status: 'closed', kilojoules: 8288.297, startAt: '2026-03-08T04:00:00Z', endAt: '2026-03-09T03:00:00Z', providerOffset: '-06:00' },
      { cycleId: '13', status: 'open_at_update', endAt: null },
      { cycleId: '14', status: 'missing_energy', estimatedKcal: null },
    ],
  })
  expect(history.whoopEnergy?.cycles[0].estimatedKcal).toBeCloseTo(1980.95, 2)
  expect(history.whoopEnergy?.cycles[1].estimatedKcal).toBeCloseTo(100, 8)
  expect([...calls.keys()].sort()).toEqual(['body_composition_measurements', 'daily_targets', 'meals', 'whoop_cycles'])
  expect(calls.get('whoop_cycles')?.getAll('provider_interval_start')).toEqual([
    'gte.2026-02-07T06:00:00.000Z', 'lt.2026-03-09T05:00:00.000Z',
  ])
  expect(calls.get('body_composition_measurements')?.get('order')).toBe('measured_on.desc,created_at.desc,id.desc')
  expect(calls.get('meals')?.getAll('meal_timestamp')).toEqual([
    'gte.2026-02-07T06:00:00.000Z', 'lt.2026-03-09T05:00:00.000Z'
  ])
  for (const params of calls.values()) expect(params.get('user_id')).toBe('eq.' + owner)
})

it('keeps observations when meal data is unavailable and pages a short history result', async () => {
  const offsets: string[] = []
  client(url => {
    if (url.pathname.endsWith('/meals')) return json({ code: 'unavailable' }, 503)
    if (url.pathname.endsWith('/daily_targets')) return json([])
    if (url.pathname.endsWith('/whoop_cycles')) return json({ code: 'unavailable' }, 503)
    const offset = url.searchParams.get('offset')!
    offsets.push(offset)
    return offset === '0'
      ? json([row], 200, '0-0/2')
      : json([{ ...row, id: anotherId }], 200, '1-1/2')
  })
  const result = await GET(read(query.replace('days=30', 'days=90')))
  expect(result.status).toBe(200)
  const history: BodyCompositionHistory = await result.json()
  expect(offsets).toEqual(['0', '1'])
  expect(history.entries.map(item => item.id)).toEqual([id, anotherId])
  expect(history.days).toHaveLength(90)
  expect(history.days.every(day => day.status === 'unavailable' && day.calories === null)).toBe(true)
  expect(history.target).toEqual({ status: 'not_configured' })
  expect(history.whoopEnergy).toMatchObject({ status: 'unavailable', observedCycles: null, cycles: [] })
})

it('withholds energy outside the selected period and never returns a foreign cycle', async () => {
  const whoop = {
    user_id: owner, cycle_id: 99, kilojoules: 8368, provider_timezone_offset: '-06:00',
    provider_interval_start: '2026-03-08T04:00:00Z', provider_interval_end: '2026-03-08T20:00:00Z',
    provider_updated_at: '2026-03-08T20:01:00Z', provider_score_state: 'SCORED',
    timing_mapping_version: 'whoop_timing_owner_v1',
  }
  for (const user_id of [owner, otherOwner]) {
    client(url => url.pathname.endsWith('/whoop_cycles')
      ? json([{ ...whoop, user_id }], 200, '0-0/1')
      : json([], 200, '*/0'))
    const response = await GET(read(query.replace('03-08', '03-07')))
    expect(response.status).toBe(200)
    const history: BodyCompositionHistory = await response.json()
    expect(history.whoopEnergy).toMatchObject(user_id === owner
      ? { scoredClosedCycles: 0, cycles: [{ status: 'outside_period', estimatedKcal: null, kilojoules: null }] }
      : { status: 'unavailable', cycles: [] })
  }
})

it('fails closed on a cross-owner observation and on malformed source coverage', async () => {
  client(url => {
    if (url.pathname.endsWith('/body_composition_measurements')) return json([{ ...row, user_id: otherOwner }], 200, '0-0/1')
    return json([], 200, '*/0')
  })
  const foreign = await GET(read())
  expect(foreign.status).toBe(200)
  expect(await foreign.json()).toMatchObject({ entries: [], coverage: { composition: { status: 'unavailable' } } })

  client(url => {
    if (url.pathname.endsWith('/daily_targets')) return json([])
    if (url.pathname.endsWith('/meals')) return json([{
      id: 'wrong', user_id: otherOwner, meal_timestamp: '2026-03-08T07:00:00Z', total_calories: '1200'
    }], 200, '0-0/1')
    return json([row], 200, '0-0/1')
  })
  const result = await GET(read())
  expect(result.status).toBe(200)
  const history: BodyCompositionHistory = await result.json()
  expect(history.entries).toEqual([entry])
  expect(history.days.every(day => day.status === 'unavailable' && day.calories === null)).toBe(true)
})

it('inserts once, verifies a same-payload retry, and rejects a different payload for that ID', async () => {
  let attempts = 0
  client((url, request) => {
    if (request.method === 'POST') {
      expect(JSON.parse(String(request.body))).toEqual({
        id, measured_on: input.measuredOn, weight_kg: 91.123, body_fat_percent: 19.25,
        measured_timezone: input.timezone, weight_input_unit: null
      })
      attempts++
      return attempts === 1 ? json(row, 201) : json({ code: '23505', message: 'duplicate key' }, 409)
    }
    expect(url.searchParams.get('id')).toBe('eq.' + id)
    expect(url.searchParams.get('user_id')).toBe('eq.' + owner)
    return json([{ ...writeRow, weight_kg: attempts === 3 ? 100 : row.weight_kg }])
  })
  for (const status of [201, 200]) {
    const result = await POST(write('POST'))
    expect(result.status).toBe(status)
    expect(await result.json()).toEqual({ entry })
  }
  const conflict = await POST(write('POST'))
  expect(conflict.status).toBe(409)
  expect(await conflict.json()).toEqual({ error: 'This measurement ID is already in use.', entry: { ...entry, weightKg: 100 } })
})

it('updates only owned values at the expected version and preserves the creation timestamp', async () => {
  let saved: typeof writeRow | null = null
  client((url, request) => {
    expect(url.searchParams.get('user_id')).toBe('eq.' + owner)
    if (request.method === 'GET') return json(url.searchParams.get('id') === 'eq.' + id && saved ? [saved] : [])
    expect(request.method).toBe('PATCH')
    expect(url.searchParams.get('measured_on')).toBe('eq.' + entry.measuredOn)
    expect(url.searchParams.get('weight_kg')).toBe('eq.' + entry.weightKg)
    expect(url.searchParams.get('body_fat_percent')).toBe('eq.' + entry.bodyFatPercent)
    const values = JSON.parse(String(request.body))
    expect(values).toEqual({ measured_on: '2026-03-07', weight_kg: 90, body_fat_percent: 19.25,
      measured_timezone: input.timezone, weight_input_unit: null })
    expect(new Headers(request.headers).get('Accept')).toBe('application/vnd.pgrst.object+json')
    if (url.searchParams.get('id') !== 'eq.' + id) return json({ code: 'PGRST116', details: 'The result contains 0 rows' }, 406)
    saved = { ...writeRow, ...values }
    return json({ id })
  })
  const edited = { ...input, measuredOn: '2026-03-07', weightKg: 90, expected }
  const result = await PATCH(write('PATCH', edited, { 'Content-Type': 'application/json; charset=utf-8', Origin: 'http://localhost' }))
  expect(result.status).toBe(200)
  expect(await result.json()).toEqual({ entry: { ...entry, measuredOn: '2026-03-07', weightKg: 90 } })
  expect((await PATCH(write('PATCH', { ...edited, id: anotherId }))).status).toBe(404)
})

it('replays a lost correction response and returns the newer owned entry on a concurrent edit', async () => {
  let current = { ...writeRow, weight_kg: '90.000' }
  client((url, request) => {
    expect(url.searchParams.get('user_id')).toBe('eq.' + owner)
    expect(url.searchParams.get('id')).toBe('eq.' + id)
    if (request.method === 'GET') return json([current])
    expect(url.searchParams.get('weight_kg')).toBe('eq.' + entry.weightKg)
    return json({ code: 'PGRST116', details: 'The result contains 0 rows' }, 406)
  })
  const body = { ...input, weightKg: 90, expected }
  const replay = await PATCH(write('PATCH', body))
  expect(replay.status).toBe(200)
  expect(await replay.json()).toEqual({ entry: { ...entry, weightKg: 90 } })

  current = { ...writeRow, weight_kg: '88.000' }
  const conflict = await PATCH(write('PATCH', body))
  expect(conflict.status).toBe(409)
  expect(await conflict.json()).toEqual({
    error: 'This measurement was changed. Review the current values.', entry: { ...entry, weightKg: 88 }
  })
})
