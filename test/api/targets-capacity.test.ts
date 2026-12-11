import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { PostgrestClient } from '@supabase/postgrest-js'
import { NextRequest } from 'next/server'
import { asTargetOwner, targetFixture } from '../database/target-fixture'
import { sqlFile } from '../database/fixture'

vi.mock('@/app/lib/auth/supabase-server', () => ({ createServerClient: vi.fn() }))
import { createServerClient } from '@/app/lib/auth/supabase-server'
import { GET, POST, PUT } from '@/app/api/targets/route'

const owner = '99999999-9999-4999-8999-999999999999'
const other = '88888888-8888-4888-8888-888888888888'
const macros = { targetProtein: 150.25, targetCarbs: 200.5, targetFat: 60.75 }
let sql: Awaited<ReturnType<typeof targetFixture>>, writes = 0
let concurrentProtein: number | undefined
const rows = async () => (await sql.query('SELECT * FROM daily_targets ORDER BY user_id')).rows

// Actual SDK + canonical route; intercepted HTTP maps to private SQL, never a provider.
const transport: typeof fetch = async (input, init) => {
  const url = new URL(String(input)), method = init?.method ?? 'GET'
  expect(url.pathname).toBe('/rest/v1/daily_targets')
  try {
    if (method === 'PATCH' && concurrentProtein !== undefined) {
      await asTargetOwner(sql, owner, tx => tx.query('UPDATE daily_targets SET target_protein=$1,target_calories=$2 WHERE user_id=$3',
        [concurrentProtein, 1988.8, owner]))
      concurrentProtein = undefined
    }
    const value = await asTargetOwner(sql, owner, async tx => {
      if (method === 'POST') {
        const row = JSON.parse(String(init?.body)); expect(row.user_id).toBe(owner); writes++
        return (await tx.query('INSERT INTO daily_targets(user_id,target_protein,target_carbs,target_fat,target_calories,tolerance_pct) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(user_id) DO UPDATE SET target_protein=EXCLUDED.target_protein,target_carbs=EXCLUDED.target_carbs,target_fat=EXCLUDED.target_fat,target_calories=EXCLUDED.target_calories,tolerance_pct=EXCLUDED.tolerance_pct RETURNING to_jsonb(daily_targets) value',
          [row.user_id,row.target_protein,row.target_carbs,row.target_fat,row.target_calories,row.tolerance_pct])).rows[0].value
      }
      expect(url.searchParams.get('user_id')).toBe('eq.' + owner)
      if (method === 'PATCH') {
        const row = JSON.parse(String(init?.body)), keys = Object.keys(row)
        expect(keys.every(key => ['target_protein','target_carbs','target_fat','target_calories','tolerance_pct'].includes(key))).toBe(true)
        const revision = url.searchParams.get('nutrition_revision')?.slice(3)
        const args = [...keys.map(key => row[key]), owner]
        const ownerFilter = 'user_id=$' + args.length
        const revisionFilter = revision ? ' AND nutrition_revision=$' + args.push(revision) : ''
        const set = keys.map((key, i) => key + '=$' + (i + 1)).join(',')
        const updated = (await tx.query('UPDATE daily_targets SET ' + set + ' WHERE ' + ownerFilter + revisionFilter +
          ' RETURNING to_jsonb(daily_targets) value', args)).rows[0]
        if (updated) writes++
        return updated?.value ?? null
      }
      expect(method).toBe('GET')
      return (await tx.query('SELECT to_jsonb(t) value FROM daily_targets t WHERE user_id=$1', [owner])).rows[0].value
    })
    if (method === 'PATCH' && value === null) {
      return Response.json({ code: 'PGRST116', details: 'The result contains 0 rows' }, { status: 406 })
    }
    return Response.json(value, { status: method === 'POST' ? 201 : 200 })
  } catch (error: any) {
    return Response.json({ code: error.code, message: error.message }, { status: 400 })
  }
}
const sdk = new PostgrestClient('https://synthetic.invalid/rest/v1', { fetch: transport })
beforeAll(async () => {
  vi.stubGlobal('fetch', () => { throw new Error('Live network prohibited') })
  sql = await targetFixture()
  await sql.exec(sqlFile('supabase/migrations/20261208123604_body_composition_measurements.sql'))
  await sql.exec(sqlFile('supabase/migrations/20261210233500_chatgpt_nutrition_weigh_ins.sql'))
  for (const id of [owner, other]) await sql.query('INSERT INTO auth.users(id) VALUES($1)', [id])
  vi.mocked(createServerClient).mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: owner } }, error: null }) }, from: sdk.from.bind(sdk) } as any)
})
beforeEach(async () => {
  writes = 0
  concurrentProtein = undefined
  await sql.exec('DELETE FROM daily_targets')
  for (const id of [owner, other]) await sql.query("INSERT INTO daily_targets(user_id,target_protein,target_carbs,target_fat,target_calories,tolerance_pct,updated_at) VALUES($1,150.25,200.5,60.75,1949.8,5,'2026-01-01Z')", [id])
})
afterAll(async () => { await sql?.close(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

for (const method of ['POST', 'PUT'] as const) {
  const call = (tolerancePct: unknown) => (method === 'POST' ? POST : PUT)(new NextRequest('http://localhost/api/targets', {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...macros, tolerancePct, userId: other, user_id: other }),
  }))
  it.each([[0,0],[0.5,0.5],[12.34,12.34],[99.99,99.99],[99.994,99.99],[99.995,100],[99.999,100],[100,100]])(`${method} persists tolerance %s as %s without changing the other owner`, async (input, expected) => {
    const before = await rows(), response = await call(input)
    expect(response.status).toBe(method === 'POST' ? 201 : 200)
    expect(await response.json()).toMatchObject({ ...macros, userId: owner, targetCalories: 1949.8, tolerancePct: expected })
    const read = await GET(new NextRequest('http://localhost/api/targets'))
    expect((await read.json()).tolerancePct).toBe(expected)
    expect((await rows()).find((row: any) => row.user_id === other)).toEqual(before.find((row: any) => row.user_id === other))
  })
  it.each([-0.001, 100.001, 101, null, '100', true, {}])(`${method} rejects invalid tolerance %j before any write`, async input => {
    const before = await rows(), response = await call(input)
    expect(response.status).toBe(400); expect(writes).toBe(0); expect(await rows()).toEqual(before)
  })
}

it('rejects a partial web update when another writer changed macros before the calorie update', async () => {
  concurrentProtein = 160
  const response = await PUT(new NextRequest('http://localhost/api/targets', {
    method: 'PUT', body: JSON.stringify({ targetFat: 65 }),
  }))
  expect(response.status).toBe(409)
  expect(writes).toBe(0)
  const current = await GET(new NextRequest('http://localhost/api/targets'))
  expect(await current.json()).toMatchObject({ targetProtein: 160, targetFat: 60.75, targetCalories: 1988.8 })
})
