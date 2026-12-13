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
      if (!Object.hasOwn(row, key) || key === 'user_id') return true
      const [op, ...bound] = value.split('.')
      const right = bound.join('.')
      const left = String(row[key])
      // PostgreSQL compares date labels lexically, and timestamps as instants.
      const compare = key === 'measured_on' ? left.localeCompare(right) : Math.sign(Date.parse(left) - Date.parse(right))
      return op === 'gte' ? compare >= 0 : op === 'lt' ? compare < 0 : op === 'lte' ? compare <= 0 : true
    }))
    return Response.json(data.map(row => ({ ...row, user_id: options.foreign ? other : row.user_id })), {
      headers: { 'Content-Range': data.length ? '0-' + (data.length - 1) + '/' + data.length : '*/0' },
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
        units: { intake: 'kcal', whoopOriginal: 'kJ', weight: 'kg' },
        historicalTargets: { status: 'unverified' },
        composition: { measuredDays: days === 30 ? 1 : 2, weightChangeKg: days === 30 ? null : -2 },
        coverage: { meals: { returnedRows: 3, unknownEatingTimeRows: 1, fullIntake: 'unknown' } },
      })
    }
  } finally { await host.close() }
})

it('pairs only explicitly timed late intake and applies the latest correction without double-counting', async () => {
  const host = await connect()
  try {
    const call = () => host.client.callTool({ name: 'get_nutrition_trends', arguments: { days: 30, timezone } })
    const first = await call()
    expect(first.structuredContent).toMatchObject({
      cycleMatches: [{ cycleId: '55', endAt: exactEnd, kilojoules: 8288.297, mealIds: [mealId],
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
