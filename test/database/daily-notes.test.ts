import type { Transaction } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { databaseFixture, sqlFile } from './fixture'

const owner = '10000000-0000-4000-8000-000000000001'
const other = '10000000-0000-4000-8000-000000000002'
const request = '20000000-0000-4000-8000-000000000001'
const another = '20000000-0000-4000-8000-000000000002'
const date = '2026-12-31'
const zone = 'America/Chicago'
const note = 'Slept poorly.\nLegs feel heavy.'
const insert = 'INSERT INTO public.coach_daily_notes(request_id, local_date, timezone, note) VALUES ($1,$2,$3,$4)'
let db: Awaited<ReturnType<typeof databaseFixture>>

beforeAll(async () => {
  db = await databaseFixture()
  await db.query('INSERT INTO auth.users(id) VALUES ($1), ($2)', [owner, other])
  // Simulate permissive project defaults. The migration must reset these grants.
  await db.exec('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role')
  await db.exec(sqlFile('supabase/migrations/20270101170000_coach_daily_notes.sql'))
}, 30_000)

afterAll(async () => { await db?.close() })

function asUser<T>(user: string, run: (tx: Transaction) => Promise<T>) {
  return db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE authenticated')
    await tx.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user])
    return run(tx)
  })
}

it('preserves independent same-day notes, scopes request IDs to the owner and rejects replacement', async () => {
  const read = 'SELECT user_id, request_id, local_date::text, timezone, note, created_at FROM public.coach_daily_notes ORDER BY request_id'
  await asUser(owner, async tx => {
    await tx.query(insert, [request, date, zone, note])
    await tx.query(insert, [another, date, zone, 'x'.repeat(1000)])
  })
  await asUser(other, async tx => {
    expect((await tx.query(read)).rows).toEqual([])
    await tx.query(insert, [request, date, zone, 'Y'])
    expect((await tx.query(read)).rows).toEqual([expect.objectContaining({ user_id: other, note: 'Y' })])
  })
  await expect(asUser(owner, tx => tx.query(insert, [request, date, zone, 'replacement'])))
    .rejects.toMatchObject({ code: '23505' })
  const common = { user_id: owner, local_date: date, timezone: zone, created_at: expect.any(Date) }
  expect(await asUser(owner, async tx => (await tx.query(read)).rows)).toEqual([
    { ...common, request_id: request, note },
    { ...common, request_id: another, note: 'x'.repeat(1000) },
  ])
})

it('blocks forged ownership and timestamps, edits, deletes, and anonymous reads and inserts', async () => {
  const args = ['30000000-0000-4000-8000-000000000001', date, zone, note]
  for (const column of ['user_id', 'created_at']) {
    const query = `INSERT INTO public.coach_daily_notes(request_id, local_date, timezone, note, ${column}) VALUES ($1,$2,$3,$4,$5)`
    await expect(asUser(owner, tx => tx.query(query, [...args, column === 'user_id' ? other : '2025-01-01'])))
      .rejects.toMatchObject({ code: '42501' })
  }
  for (const query of ["UPDATE public.coach_daily_notes SET note='changed'", 'DELETE FROM public.coach_daily_notes']) {
    await expect(asUser(owner, tx => tx.query(query))).rejects.toMatchObject({ code: '42501' })
  }
  for (const query of ['SELECT * FROM public.coach_daily_notes', insert]) {
    await expect(db.transaction(async tx => {
      await tx.exec('SET LOCAL ROLE anon')
      return tx.query(query, query === insert ? args : [])
    })).rejects.toMatchObject({ code: '42501' })
  }
})

it('rejects blank and oversized notes, invalid time zone lengths and nonfinite dates', async () => {
  for (const [day, timezone, text] of [
    [date, zone, ''], [date, zone, ' \t\n'], [date, zone, 'x'.repeat(1001)],
    [date, '  ', note], [date, 'x'.repeat(101), note], ['infinity', zone, note],
  ]) {
    await expect(asUser(owner, tx => tx.query(insert, ['40000000-0000-4000-8000-000000000001', day, timezone, text])))
      .rejects.toMatchObject({ code: '23514' })
  }
})
