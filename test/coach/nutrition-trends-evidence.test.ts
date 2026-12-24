import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { PostgrestClient } from '@supabase/postgrest-js'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createCoachingContextMcpServer } from '../../app/lib/coach/coaching-context-mcp'

const owner = '10000000-0000-4000-8000-000000000001'
const other = '10000000-0000-4000-8000-000000000002'
const readAt = '2026-11-04T18:00:00Z'
const timezone = 'America/Chicago'
const mealId = '20000000-0000-4000-8000-000000000001'
const firstMeasurementId = '30000000-0000-4000-8000-000000000001'
const exactEnd = '2026-11-01T12:00:00.000001Z'
const policy = { resource: 'https://socius.invalid/mcp', clientId: 'fixture', issuer: 'https://issuer.invalid' }

function meal(id: string, timestamp: string, calories: number, origin = 'athlete_reported') {
  const fraction = timestamp.match(/\.(\d+)Z$/)?.[1]?.padEnd(6, '0') ?? '0'
  const micros = BigInt(Date.parse(timestamp.replace(/\.\d+Z$/, 'Z'))) * BigInt(1000) + BigInt(fraction)
  return { id, user_id: owner, capture_revision: 2, capture_input_method: 'manual',
    meal_timestamp: timestamp, total_calories: calories, needs_review: false, created_at: '2026-11-03T14:00:00Z',
    capture_provenance: { schemaVersion: 1, fields: { meal_timestamp: { origin,
      sourceReferences: origin === 'athlete_reported' ? ['socius:athlete-reported-eating-time:v1:' + micros] : [] } } } }
}

async function connect(options: { foreign?: boolean; identity?: string; mealsUnavailable?: boolean } = {}) {
  const rows: Record<string, Record<string, unknown>[]> = {
    meals: [
      meal(mealId, '2026-11-01T11:59:59.999999Z', 290),
      meal('end-boundary', exactEnd, 650),
      meal('dated-late', '2026-10-31T17:00:00Z', 350, 'model_estimated'),
    ],
    body_composition_measurements: [
      { id: firstMeasurementId, user_id: owner, measured_on: '2026-09-03', weight_kg: 84, body_fat_percent: 21, created_at: '2026-09-03T17:00:00Z' },
      { id: '30000000-0000-4000-8000-000000000002', user_id: owner, measured_on: '2026-11-02', weight_kg: 82, body_fat_percent: 20.5, created_at: '2026-11-02T17:00:00Z' },
    ],
    whoop_cycles: [{
      user_id: owner, cycle_id: '55', kilojoules: '8288.297', provider_score_state: 'SCORED',
      provider_interval_start: '2026-10-31T12:00:00Z', provider_interval_end: exactEnd,
      provider_updated_at: '2026-11-01T13:00:00Z', provider_timezone_offset: '-05:00',
      timing_mapping_version: 'whoop_timing_owner_v1',
    }],
  }
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    expect(init?.method).toBe('GET')
    const url = new URL(String(input))
    const table = url.pathname.split('/').at(-1)!
    expect(Object.hasOwn(rows, table)).toBe(true)
    expect(url.searchParams.get('user_id')).toBe('eq.' + owner)
    if (options.mealsUnavailable && table === 'meals') return Response.json({}, { status: 503 })
    const data = rows[table].filter(row => [...url.searchParams].every(([key, value]) => {
      if (key === 'or') {
        const match = /^\(provider_interval_start\.gte\.([^,]+),provider_interval_end\.gt\.([^)]+)\)$/.exec(value)
        if (!match || match[1] !== match[2]) throw new Error('Unexpected interval filter')
        return Date.parse(String(row.provider_interval_start)) >= Date.parse(match[1]) ||
          Date.parse(String(row.provider_interval_end)) > Date.parse(match[1])
      }
      if (!Object.hasOwn(row, key) || key === 'user_id') return true
      const [op, ...bound] = value.split('.')
      const right = bound.join('.')
      const left = String(row[key])
      // PostgreSQL compares date labels lexically, and timestamps as instants.
      const compare = key === 'measured_on' ? left.localeCompare(right) : Math.sign(Date.parse(left) - Date.parse(right))
      return op === 'gte' ? compare >= 0 : op === 'lt' ? compare < 0 : op === 'lte' ? compare <= 0 : true
    }))
    const offset = Number(url.searchParams.get('offset') ?? 0)
    const page = data.slice(offset, offset + Number(url.searchParams.get('limit') ?? data.length))
    return Response.json(page.map(row => ({ ...row, user_id: options.foreign ? other : row.user_id })), {
      headers: { 'Content-Range': page.length ? offset + '-' + (offset + page.length - 1) + '/' + data.length : '*/0' },
    })
  })
  const rest = new PostgrestClient('https://fixture.invalid', { fetch })
  const db = { auth: { getUser: async () => ({ data: { user: { id: options.identity ?? owner } }, error: null }) },
    from: rest.from.bind(rest) } as unknown as SupabaseClient
  const authorize = vi.fn(async () => ({ db, principal: { ...policy, subject: owner, role: 'authenticated' as const,
    expiresAt: Date.now() + 60_000 } }))
  const server = createCoachingContextMcpServer(authorize, policy, { writesEnabled: false })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'nutrition-evidence-test', version: '1' })
  await server.connect(serverTransport)
  await client.connect(clientTransport)
  return { client, fetch, rows, close: async () => { await client.close(); await server.close() } }
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(readAt)) })
afterEach(() => vi.useRealTimers())

it('returns 30 and 90 calendar-day evidence through the model-visible read-only plugin tool', async () => {
  const host = await connect()
  try {
    const list = await host.client.listTools()
    expect(list.tools.find(tool => tool.name === 'get_nutrition_trends')).toMatchObject({
      annotations: { readOnlyHint: true, openWorldHint: false },
    })
    for (const days of [30, 90]) {
      const result = await host.client.callTool({ name: 'get_nutrition_trends', arguments: { days, timezone } })
      expect(result.isError).toBeFalsy()
      expect(result._meta?.nutritionCharts).toMatchObject({
        weeks: expect.arrayContaining([
          expect.objectContaining({ start: '2026-10-26', end: '2026-11-01', intake: 1290,
            loggedDays: 2, intakePartial: true, cycles: 1, burn: 8288.297 / 4.184, burnPartial: true }),
          expect.objectContaining({ start: '2026-11-02', partialWeek: true, intake: null, burn: null }),
        ]),
        measurements: expect.arrayContaining([{ date: '2026-11-02', weightKg: 82, bodyFatPercent: 20.5 }]),
      })
      expect(result.structuredContent).not.toHaveProperty('nutritionCharts')
      expect(result.structuredContent).toMatchObject({
        window: { days, timezone, endDate: '2026-11-04', endAtExclusive: '2026-11-05T06:00:00.000Z' },
        calories: { elapsedDays: days - 1, loggedDays: 2, noRecordDays: days - 3, averageLoggedCalories: 645 },
        days: expect.arrayContaining([
          expect.objectContaining({ date: '2026-10-31', estimatedBurnKcal: 8288.297 / 4.184, burnPartial: false }),
          expect.objectContaining({ date: '2026-11-01', estimatedBurnKcal: null, burnPartial: true }),
        ]),
        units: { intake: 'kcal', whoopOriginal: 'kJ', weight: 'kg' },
        historicalTargets: { status: 'unverified' },
        composition: { measuredDays: days === 30 ? 1 : 2, weightChangeKg: days === 30 ? null : -2 },
        coverage: { meals: { returnedRows: 3, unknownEatingTimeRows: 1, fullIntake: 'unknown' } },
      })
    }
  } finally { await host.close() }
})

it.each(['55', '-55'])('pairs only explicitly timed late intake and applies the latest correction without double-counting (cycle %s)', async cycleId => {
  const host = await connect()
  try {
    host.rows.whoop_cycles[0].cycle_id = cycleId
    const call = () => host.client.callTool({ name: 'get_nutrition_trends', arguments: { days: 30, timezone } })
    const first = await call()
    expect(first.structuredContent).toMatchObject({
      cycleMatches: [{ cycleId, endAt: exactEnd, kilojoules: 8288.297, mealIds: [mealId],
        loggedIntake: { status: 'partial', kcal: 290, uncertainRows: 1, mealCount: 1 } }],
      mealSources: expect.arrayContaining([
        expect.objectContaining({ entityId: mealId, revision: 2, eatenAt: '2026-11-01T11:59:59.999999Z', savedAt: '2026-11-03T14:00:00Z' }),
        expect.objectContaining({ entityId: 'dated-late', date: '2026-10-31', eatenAt: null }),
      ]),
    })
    Object.assign(host.rows.meals[0], { total_calories: 310, capture_revision: 3 })
    const corrected = await call()
    expect(corrected.structuredContent).toMatchObject({
      cycleMatches: [{ loggedIntake: { status: 'partial', kcal: 310, mealCount: 1 } }],
      mealSources: expect.arrayContaining([expect.objectContaining({ entityId: mealId, revision: 3 })]),
    })
    Object.assign(host.rows.meals[0], { meal_timestamp: '2026-11-01T11:59:00Z', capture_revision: 4 })
    const stale = await call()
    expect(stale.structuredContent).toMatchObject({
      cycleMatches: [{ loggedIntake: { status: 'partial', kcal: null, mealCount: 0, uncertainRows: 2 } }],
      mealSources: expect.arrayContaining([expect.objectContaining({ entityId: mealId, revision: 4, eatenAt: null })]),
    })
    Object.assign(host.rows.meals[0], meal(mealId, '2026-11-01T11:59:00Z', 310), { capture_input_method: 'template', entry_method: 'quick_log' })
    const copied = await call()
    expect(copied.structuredContent).toMatchObject({ cycleMatches: [{ loggedIntake: { status: 'partial', kcal: null, mealCount: 0 } }] })
  } finally { await host.close() }
})

it('isolates unavailable and foreign source rows, and rejects subject mismatch before reading', async () => {
  for (const options of [{ foreign: true }, { mealsUnavailable: true }, { identity: other }]) {
    const host = await connect(options)
    try {
      const result = await host.client.callTool({ name: 'get_nutrition_trends', arguments: { days: 90, timezone } })
      if ('identity' in options) {
        expect(result.isError).toBe(true)
        expect(host.fetch).not.toHaveBeenCalled()
      } else {
        expect(result.structuredContent).toMatchObject({
          mealSources: [], calories: { loggedDays: 0, unavailableDays: 89, averageLoggedCalories: null },
          coverage: { composition: { status: 'foreign' in options ? 'unavailable' : 'available' } },
        })
        expect(JSON.stringify(result)).not.toContain(other)
      }
    } finally { await host.close() }
  }
})

it('counts distinct saved meals once, separates review from estimates, and rejects ambiguous corrections', async () => {
  const host = await connect()
  try {
    const at = '2026-11-02T18:00:00Z'
    const pending = { ...meal('estimate', at, 400), needs_review: true,
      capture_provenance: { fields: { macros: { origin: 'model_estimated' } } } }
    host.rows.meals = [
      meal('corrected', at, 800), { ...meal('corrected', at, 900), capture_revision: 1 },
      meal('second', at, 800), pending, { ...pending },
      meal('invalid', at, -4), meal('conflict', at, 500), meal('conflict', at, 700),
    ]
    for (const days of [30, 90]) {
      const result = await host.client.callTool({ name: 'get_nutrition_trends', arguments: { days, timezone } })
      const totals = { intake: 2000, reviewed: 1600, pending: 400, estimated: 400, intakePartial: true }
      expect(result._meta?.nutritionCharts).toMatchObject({
        daily: expect.arrayContaining([expect.objectContaining({ start: '2026-11-02', mealCount: 3, ...totals })]),
        weeks: expect.arrayContaining([expect.objectContaining({ start: '2026-11-02', ...totals })]),
      })
      expect(result.structuredContent).toMatchObject({ coverage: { meals: { retrievalComplete: false } },
        days: expect.arrayContaining([expect.objectContaining({ date: '2026-11-02', calories: 2000,
          reviewedCalories: 1600, pendingReviewCalories: 400, estimatedCalories: 400 })]) })
    }
  } finally { await host.close() }
})

it('keeps pending-only dates visible without counting them toward the reviewed average', async () => {
  const host = await connect()
  try {
    host.rows.meals = [
      meal('reviewed', '2026-11-01T18:00:00Z', 1400),
      { ...meal('pending', '2026-11-02T18:00:00Z', 650), needs_review: true },
      { ...meal('missing', '2026-11-03T18:00:00Z', 0), total_calories: null, needs_review: true },
    ]
    const result = await host.client.callTool({ name: 'get_nutrition_trends', arguments: { days: 30, timezone } })
    expect(result.structuredContent).toMatchObject({
      calories: { averageLoggedCalories: 1400, loggedDays: 1, partialDays: 2 },
      days: expect.arrayContaining([
        expect.objectContaining({ date: '2026-11-02', calories: 650, reviewedCalories: 0, pendingReviewCalories: 650 }),
        expect.objectContaining({ date: '2026-11-03', calories: null, reviewedCalories: null }),
      ]),
    })
    expect(result._meta?.nutritionCharts).toMatchObject({ daily: expect.arrayContaining([
      expect.objectContaining({ start: '2026-11-02', intake: 650, intakePartial: true, pendingCount: 1 }),
      expect.objectContaining({ start: '2026-11-03', intake: null, intakePartial: true }),
    ]) })
  } finally { await host.close() }
})

it('retains all valid intake before capping correction sources and distinguishes zero from gaps', async () => {
  const host = await connect()
  try {
    host.rows.meals = [
      meal('zero', '2026-11-01T17:00:00Z', 0),
      ...Array.from({ length: 1002 }, (_, i) => meal('meal-' + i, '2026-11-02T18:00:00Z', 10)),
    ]
    const result = await host.client.callTool({ name: 'get_nutrition_trends', arguments: { days: 90, timezone } })
    expect(result._meta?.nutritionCharts).toMatchObject({ daily: expect.arrayContaining([
      expect.objectContaining({ start: '2026-11-01', intake: 0, reviewed: 0 }),
      expect.objectContaining({ start: '2026-11-02', intake: 10020, mealCount: 1002 }),
      expect.objectContaining({ start: '2026-11-03', intake: null, burn: null }),
    ]) })
    expect(result.structuredContent).toMatchObject({ sourceDetails: { meals: { available: 1003, returned: 200 } },
      days: expect.arrayContaining([expect.objectContaining({ date: '2026-11-01', calories: 0 })]) })
  } finally { await host.close() }
})

it.each([
  ['2026-11-04', '2026-11-01', '2026-11-01T05:00:00Z', '2026-11-02T06:00:00Z'],
  ['2026-03-11', '2026-03-08', '2026-03-08T06:00:00Z', '2026-03-09T05:00:00Z'],
])('keeps local midnight and the exact half-open DST interval distinct for %s', async (endDate, day, startAt, endAt) => {
  const host = await connect()
  try {
    const before = (at: string) => new Date(Date.parse(at) - 1000).toISOString()
    const after = (at: string) => new Date(Date.parse(at) + 1000).toISOString()
    const old = host.rows.whoop_cycles[0]
    host.rows.whoop_cycles = [
      { ...old, cycle_id: '54', provider_interval_start: before(startAt), provider_interval_end: null, provider_updated_at: before(startAt) },
      { ...old, provider_interval_start: startAt, provider_interval_end: endAt, provider_updated_at: after(endAt) },
    ]
    host.rows.meals = [meal('early', before(startAt), 10), meal('start', startAt, 200),
      meal('last', before(endAt), 500), meal('next', endAt, 900)]
    for (const days of [30, 90]) {
      const result = await host.client.callTool({ name: 'get_nutrition_trends', arguments: { days, timezone, endDate } })
      expect(result._meta?.nutritionCharts).toMatchObject({
        latestUpdate: after(endAt), daily: expect.arrayContaining([expect.objectContaining({
          start: day, intake: 700, burn: 8288.297 / 4.184,
          intervals: [expect.objectContaining({ startAt, endAt, timedIntake: expect.objectContaining({
            status: 'available', kcal: 700, mealCount: 2,
          }) })],
        })]),
      })
    }
  } finally { await host.close() }
})

it('compares the same closed intervals across the DST fold and a week boundary, then refreshes revisions', async () => {
  const host = await connect()
  try {
    const first = host.rows.whoop_cycles[0]
    const monday = '2026-11-02T12:00:00Z'
    Object.assign(first, { kilojoules: 4184 })
    host.rows.whoop_cycles.push({ ...first, cycle_id: '-55', provider_interval_start: exactEnd,
      provider_interval_end: monday, provider_timezone_offset: '-06:00', provider_updated_at: monday })
    host.rows.meals = [meal('first-0130', '2026-11-01T06:30:00Z', 350), meal('second-0130', '2026-11-01T07:30:00Z', 450),
      meal('boundary', exactEnd, 900), meal('monday', '2026-11-02T11:59:59.999999Z', 400), meal('outside', monday, 100)]
    const read = (zone = timezone) => host.client.callTool({ name: 'get_nutrition_trends', arguments: { days: 30, timezone: zone } })
    const result = await read()
    expect(result._meta?.nutritionCharts).toMatchObject({
      daily: expect.arrayContaining([
        expect.objectContaining({ start: '2026-10-31', intake: null, comparison: { matched: 1, intake: 800, burn: 1000, net: -200 } }),
        expect.objectContaining({ start: '2026-11-01', intake: 1700, comparison: { matched: 1, intake: 1300, burn: 1000, net: 300 } }),
      ]),
      weeks: expect.arrayContaining([expect.objectContaining({ end: '2026-11-01',
        comparison: { matched: 2, intake: 2100, burn: 2000, net: 100 } })]),
    })
    expect(result.structuredContent).toMatchObject({ days: expect.arrayContaining([
      expect.objectContaining({ date: '2026-11-02', calories: 500 }),
    ]) })
    // In Auckland the second cycle starts Monday. The same meals move with the whole interval.
    expect((await read('Pacific/Auckland'))._meta?.nutritionCharts).toMatchObject({
      weeks: expect.arrayContaining([expect.objectContaining({ start: '2026-11-02',
        comparison: { matched: 1, intake: 1300, burn: 1000, net: 300 } })]),
    })
    Object.assign(host.rows.meals[0], { needs_review: true })
    Object.assign(host.rows.meals[2], { total_calories: 600, capture_revision: 3 })
    Object.assign(host.rows.whoop_cycles[1], { kilojoules: 8368, provider_updated_at: '2026-11-03T05:00:00Z' })
    expect((await read())._meta?.nutritionCharts).toMatchObject({
      weeks: expect.arrayContaining([expect.objectContaining({ cycles: 2, end: '2026-11-01',
        comparison: { matched: 1, intake: 1000, burn: 2000, net: -1000 } })]),
    })
  } finally { await host.close() }
})

it('keeps calendar intake apart from cross-midnight matched intake and labels stale coverage', async () => {
  const host = await connect()
  try {
    const result = await host.client.callTool({ name: 'get_nutrition_trends', arguments: { days: 30, timezone } })
    expect(result._meta?.nutritionCharts).toMatchObject({
      stale: true, latestUpdate: '2026-11-01T13:00:00Z',
      daily: expect.arrayContaining([
        expect.objectContaining({ start: '2026-10-31', intake: 350, burn: 8288.297 / 4.184,
          comparison: null, intervals: [expect.objectContaining({ timedIntake: expect.objectContaining({ status: 'partial', kcal: 290 }) })] }),
        expect.objectContaining({ start: '2026-11-01', intake: 940, burn: null, comparison: null }),
      ]),
    })
  } finally { await host.close() }
})

it('excludes an overlap across the shorter window boundary without exposing the preceding cycle', async () => {
  const host = await connect()
  try {
    const base = host.rows.whoop_cycles[0]
    // The 30-day window begins Oct 6 at 05:00 UTC. The first cycle started Oct 5 local.
    host.rows.whoop_cycles = [
      { ...base, cycle_id: '54', provider_interval_start: '2026-10-06T03:00:00Z', provider_interval_end: '2026-10-06T10:00:00Z',
        provider_updated_at: '2026-11-04T17:00:00Z' },
      { ...base, provider_interval_start: '2026-10-06T09:00:00Z', provider_interval_end: '2026-10-07T04:00:00Z' },
    ]
    for (const days of [30, 90]) {
      const result = await host.client.callTool({ name: 'get_nutrition_trends', arguments: { days, timezone } })
      expect(result._meta?.nutritionCharts).toMatchObject({
        stale: true, latestUpdate: '2026-11-01T13:00:00Z',
        daily: expect.arrayContaining([expect.objectContaining({ start: '2026-10-06', burn: null,
          intervals: [expect.objectContaining({ status: 'overlap', timedIntake: null })] })]),
      })
      expect(result.structuredContent).toMatchObject({ cycleMatches: [],
        days: expect.arrayContaining((days === 30 ? ['2026-10-06'] : ['2026-10-05', '2026-10-06'])
          .map(date => expect.objectContaining({ date, estimatedBurnKcal: null, burnPartial: true, overlapExcluded: true }))),
        coverage: { whoop: { latestCycleStale: true, latestCycleUpdatedAt: '2026-11-01T13:00:00Z' } },
        whoopEnergy: { observedCycles: days === 30 ? 1 : 2 } })
      if (days === 30) expect(JSON.stringify(result)).not.toContain('2026-10-06T03:00:00Z')
    }
  } finally { await host.close() }
})

it('keeps dense 90-day chart and chat totals intact when correction references must be trimmed', async () => {
  const host = await connect()
  try {
    const at = (daysAgo: number) => new Date(Date.parse(readAt) - daysAgo * 86400000).toISOString()
    const base = host.rows.whoop_cycles[0]
    host.rows.whoop_cycles = Array.from({ length: 89 }, (_, i) => ({
      ...base, cycle_id: String(i + 1), provider_interval_start: at(89 - i),
      provider_interval_end: at(88 - i), provider_updated_at: at(88 - i),
    }))
    host.rows.body_composition_measurements = Array.from({ length: 90 }, (_, i) => ({
      ...host.rows.body_composition_measurements[0], id: '30000000-0000-4000-8000-' + String(i).padStart(12, '0'),
      measured_on: at(i).slice(0, 10), created_at: at(i),
    }))
    host.rows.meals = Array.from({ length: 360 }, (_, i) =>
      meal('20000000-0000-4000-8000-' + String(i).padStart(12, '0'), at(89 - Math.floor(i / 4)), 500))
    const result = await host.client.callTool({ name: 'get_nutrition_trends', arguments: { days: 90, timezone } })
    expect(result.isError).toBeFalsy()
    const facts = result.structuredContent as { days: unknown[]; mealSources: unknown[] }
    expect(facts.days).toHaveLength(90)
    expect(facts.mealSources.length).toBeLessThan(200)
    expect(result.structuredContent).toMatchObject({
      days: expect.arrayContaining([expect.objectContaining({ date: '2026-11-02', calories: 2000,
        estimatedBurnKcal: 8288.297 / 4.184 })]),
    })
    expect(result._meta?.nutritionCharts).toMatchObject({ daily: expect.arrayContaining([
      expect.objectContaining({ start: '2026-11-02', intake: 2000, burn: 8288.297 / 4.184 }),
    ]) })
  } finally { await host.close() }
})
