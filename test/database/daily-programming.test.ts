import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createCoachingContextMcpServer } from '@/app/lib/coach/coaching-context-mcp'
import { sqlFile } from './fixture'
import { sourceClient } from './supervised-lifecycle-fixture'
import { mcpActivityFixture } from './mcp-activity-fixture'
import { contextClient, contextRows } from '../fixtures/coaching-context'
import { workSnapshot } from '../fixtures/coach-performed-work'

const owner = randomUUID(), other = randomUUID(), historyId = randomUUID()
const dates = ['2026-10-18', '2026-10-19', '2026-10-20']
const policy = { clientId: 'test', issuer: 'https://synthetic.invalid', resource: 'https://synthetic.invalid/api/mcp' }
const legacyRevision = randomUUID()
let sql: PGlite
beforeAll(async () => {
  sql = await mcpActivityFixture()
  for (const name of ['20261122002519_coach_daily_checkins', '20261122135004_coach_daily_checkin_ratings',
    '20261126132624_coach_daily_session_draft']) {
    await sql.exec(sqlFile('supabase/migrations/' + name + '.sql'))
  }
  await sql.query('INSERT INTO auth.users(id) VALUES ($1), ($2)', [owner, other])
  for (const day of dates) await sql.query(`INSERT INTO public.coach_daily_checkins
    VALUES ($1, $2, 'usual', 'usual', 'usual', 'usual', 'usual')`, [owner, day])
  const date = '2026-09-30'
  await sql.query(`INSERT INTO public.coach_daily_checkins(user_id,local_date,stress,fatigue,sleep,soreness,motivation,session_draft)
    VALUES ($1, $2, 'usual', 'usual', 'usual', 'usual', 'usual', $3)`, [owner,date, { date, revision: legacyRevision,
    draft: { date, dayType: 'rest', warmUp: [], mainWork: [], supportingWork: [], cooldown: [] }, editFeedback: [] }])
  await sql.exec(sqlFile('supabase/migrations/20261221151500_daily_programming.sql'))
  await sql.exec(sqlFile('supabase/migrations/20260923010000_coaching_write_pause.sql'))
  await sql.exec(sqlFile('supabase/migrations/20261222133000_chat_training_weeks.sql'))
}, 30_000)
afterAll(async () => { await sql?.close() })

it('accepts an existing dated draft once without backfilling history or granting owner writes', async () => {
  await sql.exec('BEGIN')
  try {
    const date = '2026-09-30'
    const db = sourceClient(sql, owner)
    const service = sourceClient(sql, owner, 'service_role')
    expect((await db.from('daily_prescriptions').select('revision')).data).toEqual([])
    const accept = () => service.rpc('accept_daily_prescription', { p_owner: owner, p_date: date, p_revision: legacyRevision })
    expect((await accept()).data).toMatchObject({ revision: legacyRevision })
    expect((await accept()).data).toMatchObject({ revision: legacyRevision })
    expect((await db.from('daily_prescriptions').select('existing_at_upgrade')).data).toEqual([{ existing_at_upgrade: true }])
    const privileges = await sql.query(`SELECT has_table_privilege('authenticated', 'public.daily_prescriptions', 'UPDATE') AS can_edit,
      has_table_privilege('authenticated','public.daily_acceptances','INSERT') AS can_accept,
      has_table_privilege('anon','public.daily_completions','SELECT') AS can_read`)
    expect(privileges.rows).toEqual([{ can_edit: false, can_accept: false, can_read: false }])
  } finally { await sql.exec('ROLLBACK') }
})

// Only unrelated coaching context is synthetic. The check-in, journal, ledger,
// workout capture, replay, readbacks and review run under real PostgreSQL roles.
function clients() {
  const db = sourceClient(sql, owner)
  const service = sourceClient(sql, owner, 'service_role')
  const rows = contextRows()
  rows.training_programs = []; rows.training_plan_versions = []; rows.prescribed_sessions = []
  rows.workouts = [{ ...workSnapshot().workouts[0], id: historyId, workout_date: '2026-10-17',
    created_at: '2026-10-17T12:00:00Z', updated_at: '2026-10-17T12:00:00Z', execution_status: 'completed' }]
  for (const records of Object.values(rows)) for (const row of records) row.user_id = owner
  const context = contextClient(rows).db
  const writer = { ...service, from(table: string) {
    expect(table).toBe('coach_daily_checkins')
    return { update({ session_draft }: {session_draft: unknown}) {
      const filters: Record<string, unknown> = {}
      const query = {
        eq(key: string, value: unknown) { filters[key] = value; return query },
        is(key: string, value: unknown) { return query.eq(key, value) },
        async select() {
          await sql.exec('SET LOCAL ROLE service_role')
          const result = await sql.query(`UPDATE public.coach_daily_checkins SET session_draft=$1
            WHERE user_id=$2 AND local_date=$3 AND check_in_revision=$4 AND session_draft->>'revision' IS NOT DISTINCT FROM $5
            RETURNING user_id,local_date::text,check_in_revision,session_draft`, [session_draft, filters.user_id, filters.local_date,
            filters.check_in_revision, filters['session_draft->>revision']])
          return { data: result.rows, error: null }
        },
      }
      return query
    } }
  } } as unknown as SupabaseClient
  const today = { ...db, from: (table: string) => table === 'coach_daily_checkins' || table.startsWith('daily_')
    ? db.from(table) : context.from(table) } as SupabaseClient
  return { db, today, writer }
}

const reported = { origin: 'athlete_reported', reviewState: 'athlete_confirmed', sourceReferences: ['synthetic:report'] }
function workout(date: string, revision?: string) {
  return { requestId: randomUUID(), record: { workout_date: date, input_text: 'Bench and row',
    blocks: [{ block_type: 'STRENGTH', title: 'Working sets', segments: [{ rounds: null, events: [
      { movement_name: 'Bench', performed: { sets: 2, reps: 4, load: { value: 100, unit: 'lb' } } },
      { movement_name: 'Row', performed: { time_s: 40 } },
    ] }] }] },
    provenance: { occurrence: reported, fields: { workout_date: reported, input_text: reported, blocks: reported, quantities: reported } },
    ...(revision ? { todaySession: { revision, events: [{ plannedIndex: 1, restSeconds: 90 }, { plannedIndex: null }], skipped: [2] } } : {}),
  }
}

it('preserves three Today decisions and commits only explicit, verified daily links through MCP', async () => {
  await sql.exec('BEGIN')
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.stubEnv('RECOMMENDATIONS_ENABLED', 'false')
  const { db, today, writer } = clients()
  let context = today
  const server = createCoachingContextMcpServer(async () => ({ db: context,
    principal: { ...policy, subject: owner, role: 'authenticated', expiresAt: Date.now() + 60_000 } }),
  policy, { todayEnabled: true, writesEnabled: true, createDraftStorageClient: () => writer })
  const client = new Client({ name: 'daily-programming', version: '1.0.0' })
  const [transport, host] = InMemoryTransport.createLinkedPair()
  async function call(name: string, args: Record<string, unknown>, reject = false) {
    const result = await client.callTool({ name, arguments: args })
    expect(Boolean(result.isError), JSON.stringify(result.content)).toBe(reject)
    return result.structuredContent as Record<string, any>
  }
  try {
    await server.connect(host)
    await client.connect(transport)
    const tzOffset = 360
    const prepare = () => call('prepare_today_session_draft', { tzOffset })
    const revisions: string[] = []
    for (const [i, date] of dates.entries()) {
      vi.setSystemTime(date + 'T18:00:00Z')
      const ready = await prepare()
      expect(ready.status, JSON.stringify(ready.message)).toBe('ready')
      const walk = { activity: 'Walk', dose: '5 min', effort: 'Easy', rest: 'None' }
      const draft = { title: 'Strength', objective: 'Train', weekReview: 'Prior session logged', rationale: 'Supports goal',
        checkInAdjustment: 'Usual readiness', goalId: ready.evidence.goals[0].id, sourceWorkoutIds: [historyId],
        scaleWhen: 'Slow down if tired', stopWhen: 'Stop for pain', planUse: 'new', warmUp: [walk], cooldown: [],
        mainWork: [{ activity: 'Press', dose: '3 x 5 at 80 lb', effort: 'Easy', rest: '1 min' }], supportingWork: [walk] }
      const preview = await call('prepare_today_session_draft', { tzOffset, previewOnly: true })
      const shown = await call('show_today_session_draft', { tzOffset, draft, contextId: preview.contextId })
      expect(shown).not.toHaveProperty('draftRevision')
      const save = (contextId: string, edit = {}) => call('save_today_session_draft', { tzOffset, contextId, draft, ...edit })
      const first = await save(ready.contextId)
      const reopened = await prepare()
      expect(reopened).toMatchObject({ draftRevision: first.draftRevision, decision: 'pending' })
      expect(await save(reopened.contextId)).toMatchObject({ draftRevision: first.draftRevision })
      const card = await client.callTool({ name: 'open_socius_today', arguments: { tzOffset } })
      expect(card._meta).toMatchObject({ today: { sessionDraftStatus: 'saved', sessionDraft: { title: 'Strength' } } })
      let revision = first.draftRevision
      if (i === 1) {
        draft.mainWork = [{ activity: 'Bench', dose: '4 x 6 at 105 lb', rest: '2 min', effort: 'Easy' }]
        draft.warmUp[0] = { ...walk, dose: '4 min' }
        revision = (await save(reopened.contextId, { athleteEditFeedback: 'Swap press for bench' })).draftRevision
        await call('accept_today_session', { date, tzOffset, draftRevision: first.draftRevision }, true)
      }
      revisions.push(revision)
      if (i === 2) continue
      const accept = () => call('accept_today_session', { date, tzOffset, draftRevision: revision })
      expect(await accept()).toEqual(await accept())
      expect(await prepare()).toMatchObject({ decision: 'accepted', draftRevision: revision })
      const acceptedCard = await client.callTool({ name: 'open_socius_today', arguments: { tzOffset } })
      expect(acceptedCard._meta).toMatchObject({ today: { sessionDecision: 'accepted' } })
    }
    context = db
    await call('create_workout', workout(dates[0])) // same date, explicitly standalone
    await call('create_workout', workout(dates[2], revisions[2]), true)
    await call('create_workout', workout(dates[0], revisions[1]), true)
    const bad = workout(dates[1], revisions[1])
    bad.todaySession!.skipped = [15]
    await call('create_workout', bad, true)
    const duplicate = workout(dates[1], revisions[1])
    duplicate.todaySession!.events[1].plannedIndex = 1
    await call('create_workout', duplicate, true)
    const unverified = workout(dates[1], revisions[1])
    unverified.provenance.fields.quantities = { ...reported, origin: 'model_estimated' }
    await call('create_workout', unverified, true)
    const actual = workout(dates[1], revisions[1])
    const saved = await call('create_workout', actual)
    expect(saved.activity).toMatchObject({ state: 'saved', linkedTodayRevision: revisions[1] })
    expect(await call('create_workout', actual)).toEqual(saved)
    await call('create_workout', { ...actual, requestId: randomUUID() }, true)
    expect((await db.from('workouts').select('id')).data).toHaveLength(2)
    expect((await db.from('daily_prescriptions').select('revision')).data).toHaveLength(4)
    vi.setSystemTime('2099-01-01T12:00:00Z')
    const result = await call('get_monthly_training_review', { month: '2026-10', timezone: 'America/Chicago' })
    expect(result.review.dailyProgramming).toMatchObject({
      status: 'available', presentedDays: 3, decisions: {
        acceptedAsWritten: { count: 1, denominator: 3, rate: 1/3 }, acceptedWithChanges: { count: 1 }, noDecision: { count: 1 },
      }, linkedCompletion: { count: 1, denominator: 2, rate: 0.5 },
    })
    const [unchanged, edited, undecided] = result.review.dailyProgramming.days
    expect(unchanged.execution).toBeNull()
    expect(undecided.decision).toBe('no_decision')
    expect(edited.versions[1]).toMatchObject({ feedback: 'Swap press for bench', changes: [
      { before: { quantities: { durationSeconds: 300 } }, after: { quantities: { durationSeconds: 240 } } },
      { kind: 'substitution', before: { activity: 'Press', quantities: { sets: 3, reps: 5 } },
        after: { activity: 'Bench', quantities: { load: { value: 105 }, restSeconds: 120 } } },
    ] })
    expect(edited.execution.work).toMatchObject([
      { status: 'modified', changes: [{ field: 'sets' }, { field: 'reps' }, { field: 'load' }, { field: 'restSeconds' }] },
      { status: 'extra' }, { status: 'unreported' }, { status: 'skipped' },
    ])
    expect(edited.execution.workoutId).toBe(saved.activity.receipt.entityId)
    vi.stubEnv('SOCIUS_MCP_ACTIVITY_CORRECTIONS_V2_ENABLED', 'true')
    await call('amend_workout', { requestId: randomUUID(), entityId: saved.activity.receipt.entityId, expectedRevision: 1,
      changes: { notes: 'Updated note' }, provenance: { fields: { notes: reported } } })
    const corrected = await call('get_monthly_training_review', { month: '2026-10', timezone: 'America/Chicago' })
    expect(corrected.review.dailyProgramming.days[1].execution).toEqual(edited.execution)
    expect(corrected.review.dailyProgramming.linkedCompletion).toEqual({ count: 1, denominator: 2, rate: 0.5 })
    const foreign = sourceClient(sql, other)
    expect((await foreign.rpc('read_daily_programming', { p_start: dates[0], p_end: dates[2], p_cutoff: new Date().toISOString() })).data).toEqual([])
    expect((await foreign.rpc('accept_daily_prescription', { p_owner: owner, p_date: dates[2], p_revision: revisions[2] })).error?.code).toBe('42501')
    await sql.exec('SET LOCAL ROLE authenticated')
    await sql.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [owner])
    await sql.query("UPDATE public.coach_daily_checkins SET stress='higher' WHERE local_date=$1", [dates[1]])
    expect((await db.from('daily_prescriptions').select('revision')).data).toHaveLength(4)
    expect((await db.from('daily_acceptances').select('revision')).data).toHaveLength(2)
  } finally {
    vi.useRealTimers(); vi.unstubAllEnvs()
    await client.close(); await server.close()
    await sql.exec('ROLLBACK')
  }
}, 30_000)
