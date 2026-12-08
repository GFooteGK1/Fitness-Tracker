import type { Transaction } from '@electric-sql/pglite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { databaseFixture, sqlFile } from './fixture'

const table = 'public.body_composition_measurements'
const migration = 'supabase/migrations/20261208123604_body_composition_measurements.sql'
const [firstOwner, secondOwner, profileOwner] = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333'
]
const [firstId, secondId, thirdId] = [
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
]
let db: Awaited<ReturnType<typeof databaseFixture>>

beforeEach(async () => {
  db = await databaseFixture()
  for (const id of [firstOwner, secondOwner, profileOwner]) {
    await db.query('INSERT INTO auth.users(id) VALUES($1)', [id])
  }
}, 30000)

afterEach(async () => {
  await db?.close()
})

function asUser<T>(owner: string, run: (tx: Transaction) => Promise<T>) {
  return db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE authenticated')
    await tx.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [owner])
    return run(tx)
  })
}

const insert = `INSERT INTO ${table}(id, measured_on, weight_kg, body_fat_percent)
  VALUES ($1, $2, $3, $4) RETURNING *`

it('adds empty history without rewriting existing Profile JSON or exposing default table grants', async () => {
  const profileSchema = sqlFile('docs/migrations/complete-holistic-migration.sql')
  const start = profileSchema.indexOf('CREATE TABLE user_profiles (')
  await db.exec(profileSchema.slice(start, profileSchema.indexOf('\n);', start) + 3))
  await db.query('INSERT INTO user_profiles(user_id,body_metrics) VALUES($1,$2),($3,$4)', [
    profileOwner, { weight_kg: null, body_fat_pct: 18.3, height_cm: 179 },
    secondOwner, { weight_kg: 83, height_cm: 181 }
  ])
  const profiles = () => db.query('SELECT * FROM user_profiles ORDER BY user_id')
  const before = (await profiles()).rows
  await db.exec('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO PUBLIC,anon,authenticated,service_role')
  await db.exec(sqlFile(migration))

  expect((await profiles()).rows).toEqual(before)
  expect((await db.query(`SELECT * FROM ${table}`)).rows).toEqual([])
  expect((await db.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid=$1::regclass", [table])).rows)
    .toEqual([{ relrowsecurity: true, relforcerowsecurity: true }])
  for (const role of ['anon', 'service_role']) {
    await expect(db.transaction(async tx => {
      await tx.exec(role === 'anon' ? 'SET LOCAL ROLE anon' : 'SET LOCAL ROLE service_role')
      return tx.query(`SELECT * FROM ${table}`)
    })).rejects.toMatchObject({ code: '42501' })
  }
}, 30000)

it('allows same-date measurements and owner-scoped request IDs, corrections, and account cascade', async () => {
  await db.exec(sqlFile(migration))
  const first = (await asUser(firstOwner, tx => tx.query<{ created_at: Date }>(
    insert, [firstId, '2026-03-08', 90.125, 18.2]
  ))).rows[0]
  await asUser(firstOwner, tx => tx.query(insert, [secondId, '2026-03-08', 90.125, 18.2]))
  await expect(asUser(firstOwner, tx => tx.query(insert, [firstId, '2026-03-08', 90.125, 18.2])))
    .rejects.toMatchObject({ code: '23505' })
  await asUser(secondOwner, tx => tx.query(insert, [firstId, '2026-03-08', 98, 23]))

  const corrected = await asUser(firstOwner, async tx => {
    expect((await tx.query(`SELECT id FROM ${table} ORDER BY id`)).rows).toEqual([{ id: firstId }, { id: secondId }])
    return tx.query(`UPDATE ${table} SET measured_on='2026-03-07', weight_kg=92, body_fat_percent=18.15 WHERE id=$1
      RETURNING id,user_id,measured_on::text,weight_kg,body_fat_percent,created_at`, [firstId])
  })
  expect(corrected.rows).toEqual([{
    id: firstId, user_id: firstOwner, created_at: first.created_at,
    measured_on: '2026-03-07', weight_kg: '92.000', body_fat_percent: '18.15'
  }])
  await asUser(secondOwner, async tx => {
    expect((await tx.query(`SELECT id FROM ${table}`)).rows).toEqual([{ id: firstId }])
    expect((await tx.query(`UPDATE ${table} SET weight_kg=74 WHERE id=$1 RETURNING id`, [secondId])).rows).toEqual([])
  })
  await db.query('DELETE FROM auth.users WHERE id=$1', [firstOwner])
  expect((await db.query(`SELECT id,user_id FROM ${table}`)).rows).toEqual([{ id: firstId, user_id: secondOwner }])
}, 30000)

it('prevents ownership, creation time, and identity changes and rejects invalid pairs atomically', async () => {
  await db.exec(sqlFile(migration))
  await asUser(firstOwner, tx => tx.query(insert, [firstId, '2026-03-08', 90, 19]))

  for (const forbidden of [
    `UPDATE ${table} SET user_id=user_id`,
    `UPDATE ${table} SET created_at=now()`,
    `UPDATE ${table} SET id=id`,
    `DELETE FROM ${table}`,
    `INSERT INTO ${table}(id,user_id,measured_on,weight_kg,body_fat_percent)
      VALUES ('${thirdId}','${secondOwner}','2026-03-08',75,15)`,
    `INSERT INTO ${table}(id,created_at,measured_on,weight_kg,body_fat_percent)
      VALUES ('${thirdId}',now(),'2026-03-08',75,15)`
  ]) {
    await expect(asUser(firstOwner, tx => tx.query(forbidden))).rejects.toMatchObject({ code: '42501' })
  }
  for (const [date, weight, fat, code] of [
    ['2026-03-08', 19.999, 18, '23514'],
    ['2026-03-08', 'NaN', 18, '23514'],
    ['2026-03-08', 90, 100, '23514'],
    ['infinity', 90, 18, '23514'],
    ['2026-03-08', 90, null, '23502']
  ]) {
    await expect(asUser(firstOwner, tx => tx.query(insert, [thirdId, date, weight, fat])))
      .rejects.toMatchObject({ code })
  }
  await expect(asUser(firstOwner, tx => tx.query(
    `UPDATE ${table} SET weight_kg=79, body_fat_percent=0 WHERE id=$1`, [firstId]
  ))).rejects.toMatchObject({ code: '23514' })
  expect((await db.query(`SELECT id,weight_kg,body_fat_percent FROM ${table}`)).rows)
    .toEqual([{ id: firstId, weight_kg: '90.000', body_fat_percent: '19.00' }])
}, 30000)
