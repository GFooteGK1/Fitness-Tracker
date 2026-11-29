import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createActivityRecordTool } from '@/app/lib/coach/activity-record-tools'
import { appendWorkoutOutcome, readWorkoutOutcomes } from '@/app/lib/coach/workout-outcome-journal'
import { GET } from '@/app/api/ops/workout-save-outcomes/route'
import { workoutOutcomeFixture, workoutJournalClient } from '../database/workout-outcome-fixture'
import { mcpOwnerClient } from '../database/mcp-activity-fixture'

vi.mock('@/app/lib/auth/supabase-server', () => ({ createServiceRoleClient: () => service }))

const owner = randomUUID(), other = randomUUID()
const token = 'synthetic-token-for-loopback-qualification-only'
const policy = { clientId: 'synthetic-client', issuer: 'https://issuer.invalid', resource: 'https://socius.invalid/api/mcp' }
let sql: PGlite
let service: ReturnType<typeof workoutJournalClient>
let startCursor: string

function input() {
  const record = {
    workout_date: '2026-01-14', input_text: 'private synthetic completed session', notes: 'private fixture notes',
    blocks: [{ block_type: 'STRENGTH', title: 'private block', segments: [{ rounds: null,
      events: [{ movement_name: 'private movement', performed: { reps: 7 } }] }] }],
  }
  const field = { origin: 'athlete_reported', reviewState: 'athlete_confirmed', sourceReferences: ['synthetic:private-reference'] }
  const fields = Object.fromEntries([...Object.keys(record), 'quantities'].map(key => [key, field]))
  return { requestId: randomUUID(), record, provenance: { occurrence: field, fields } }
}

async function actor(subject: string) {
  await sql.exec('SET ROLE authenticated')
  await sql.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [subject])
}

async function save(command: ReturnType<typeof input>, subject = owner, db?: SupabaseClient) {
  await actor(subject)
  const principal = { ...policy, role: 'authenticated', subject, expiresAt: Date.now() + 60_000 }
  const tool = createActivityRecordTool(async () => ({ principal, db: db ?? mcpOwnerClient(sql, subject).db }), policy, 'create_workout')
  const result = await tool.call(command)
  return result.structuredContent.activity as { receipt: { entityId: string; operationId: string; requestId: string }; state: string }
}

async function inject(statement: string, values: unknown[]) {
  await sql.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE NONE')
    await tx.query(statement, values)
  })
}

async function createCorrelatedDuplicate(first: { entityId: string; operationId: string; requestId: string }) {
  const extra = randomUUID()
  await sql.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE NONE')
    // This synthetic defect writes a second real row under the *same* capture child.
    await tx.query(`INSERT INTO workouts
      SELECT (jsonb_populate_record(NULL::public.workouts, to_jsonb(w) || jsonb_build_object('id', $2::uuid))).*
      FROM workouts w WHERE w.id=$1 AND w.user_id=auth.uid()`, [first.entityId, extra])
    await tx.query(`SELECT capture_snapshot('workout', $1, id, false, NULL, payload->'record',
      (payload->>'eventAt')::timestamptz, 'date') FROM logging_request_items WHERE id=$2`, [extra, first.operationId])
    await tx.query(`UPDATE logging_requests SET entities=entities || jsonb_build_array(jsonb_build_object('kind','workout','id',$2::uuid))
      WHERE id=$1`, [first.requestId, extra])
  })
  return extra
}

function replayRequest(after: string, limit = 100, bearer = token) {
  return new Request('https://socius.invalid/api/ops/workout-save-outcomes?after=' + after + '&limit=' + limit,
    { headers: { Authorization: 'Bearer ' + bearer } })
}

async function replay(after = startCursor, limit = 100) {
  const response = await GET(replayRequest(after, limit))
  expect(response.status).toBe(200)
  return await response.json() as { events: {
    reference: string; attempt_id: string; outcome: string; elapsed_ms: number; observed_at: string; request_status: string
  }[]; next_cursor: string }
}

beforeAll(async () => {
  vi.stubEnv('VERCEL_ENV', '')
  vi.stubEnv('SOCIUS_WORKOUT_OUTCOME_ENVIRONMENT', 'controlled')
  vi.stubEnv('SOCIUS_WORKOUT_OUTCOME_OWNER_ID', owner)
  vi.stubEnv('SOCIUS_WORKOUT_OUTCOME_REPLAY_TOKEN', token)
  vi.stubEnv('SOCIUS_MCP_ACTIVITY_CORRECTIONS_V2_ENABLED', 'true')
  sql = await workoutOutcomeFixture()
  service = workoutJournalClient(sql)
  await sql.query('INSERT INTO auth.users(id) VALUES ($1), ($2)', [owner, other])
}, 30_000)

beforeEach(async () => { startCursor = (await replay('0')).next_cursor })
afterAll(async () => { await sql?.close(); vi.unstubAllEnvs() })

describe('workout-save evidence from authenticated capture through private replay', () => {
  it('saves once for the intended owner and date; paginates retries and independent identical workouts without disclosing source data', async () => {
    const command = input()
    const before = Date.now()
    const first = await save(command)
    const retry = await save(command)
    expect(retry.receipt).toEqual(first.receipt)
    const stored = await sql.query<{ id: string; owner: string; day: string; notes: string }>(
      'SELECT id, user_id AS owner, workout_date::text AS day, notes FROM workouts WHERE id=$1', [first.receipt.entityId])
    expect(stored.rows).toEqual([{ id: first.receipt.entityId, owner, day: command.record.workout_date, notes: command.record.notes }])
    const revisions = await sql.query('SELECT original_entity_id FROM activity_revisions WHERE operation_id=$1', [first.receipt.operationId])
    expect(revisions.rows).toEqual([{ original_entity_id: first.receipt.entityId }])
    const independent = await save({ ...command, requestId: randomUUID() })
    expect(independent.receipt.entityId).not.toBe(first.receipt.entityId)
    const after = Date.now()

    const all = await replay()
    expect(all.events.map(event => event.outcome)).toEqual(['verified', 'verified', 'verified'])
    const [original, repeated, independentObservation] = all.events
    expect(repeated.reference).toBe(original.reference)
    expect(independentObservation.reference).not.toBe(original.reference)
    expect(new Set(all.events.map(event => event.attempt_id)).size).toBe(3)
    for (const event of all.events) {
      expect(Object.keys(event).sort()).toEqual(['attempt_id', 'elapsed_ms', 'environment', 'observed_at', 'outcome', 'reference', 'request_status', 'workflow'])
      expect(event).toMatchObject({ environment: 'controlled', workflow: 'workout_logging', request_status: 'completed' })
      expect(event.elapsed_ms).toBeGreaterThanOrEqual(0)
      expect(event.elapsed_ms).toBeLessThanOrEqual(after - before + 1)
      expect(Date.parse(event.observed_at)).toBeGreaterThanOrEqual(before)
      expect(Date.parse(event.observed_at)).toBeLessThanOrEqual(after)
    }
    const exported = JSON.stringify(all)
    for (const privateValue of [owner, other, command.requestId, first.receipt.entityId, first.receipt.operationId,
      first.receipt.requestId, command.record.workout_date, command.record.notes, command.record.input_text, 'private block',
      'private movement', 'synthetic:private-reference']) expect(exported).not.toContain(privateValue)
    const page = await replay(startCursor, 1), tail = await replay(page.next_cursor)
    expect([...page.events, ...tail.events]).toEqual(all.events)
    expect(await replay(startCursor, 1)).toEqual(page)
    expect(await replay(tail.next_cursor)).toEqual({ events: [], next_cursor: tail.next_cursor })
  })

  it('keeps an ambiguous write acknowledgement separate from independently recovered receipt and revision evidence', async () => {
    const command = input()
    const db = mcpOwnerClient(sql, owner).db, original = db.rpc.bind(db)
    let interrupted = false
    db.rpc = (async (name: string, args: Record<string, unknown>) => {
      const result = await original(name, args)
      if (name === 'commit_logging_request_item' && !result.error) {
        interrupted = true
        await new Promise(resolve => setTimeout(resolve, 25))
        throw new Error('Synthetic acknowledgement loss after the SQL transaction committed')
      }
      return result
    }) as unknown as typeof db.rpc
    await expect(save(command, owner, db)).rejects.toThrow()
    expect(interrupted).toBe(true)
    const retry = await save(command)
    const result = await sql.query('SELECT original_entity_id FROM activity_revisions WHERE operation_id=$1', [retry.receipt.operationId])
    expect(result.rows).toEqual([{ original_entity_id: retry.receipt.entityId }])
    const [lost, recovered] = (await replay()).events
    expect(lost).toMatchObject({ request_status: 'unconfirmed', outcome: 'verified' })
    expect(lost.elapsed_ms).toBeGreaterThanOrEqual(20)
    expect(recovered).toMatchObject({ reference: lost.reference, request_status: 'completed', outcome: 'verified' })
    expect(recovered.attempt_id).not.toBe(lost.attempt_id)
  })

  it('confirms two distinct matching workouts attributed exclusively to the same capture child', async () => {
    const command = input()
    const { receipt } = await save(command)
    const extra = await createCorrelatedDuplicate(receipt)
    expect((await save(command)).receipt).toEqual(receipt)
    const rows = await sql.query<{ id: string }>('SELECT w.id FROM workouts w JOIN activity_revisions r ON (w.id,w.user_id)=(r.workout_id,r.user_id) WHERE r.operation_id=$1', [receipt.operationId])
    expect(rows.rows.map(row => row.id).sort()).toEqual([receipt.entityId, extra].sort())
    const [original, duplicate] = (await replay()).events
    expect(duplicate).toMatchObject({ outcome: 'confirmed_duplicate', request_status: 'completed', reference: original.reference })
  })

  it('withholds duplicate confirmation when a different request holds the second receipt', async () => {
    const command = input()
    const first = await save(command)
    const independent = await save({ ...command, requestId: randomUUID() })
    expect((await replay()).events.map(event => event.outcome)).toEqual(['verified', 'verified'])
    await inject('UPDATE activity_revisions SET operation_id=$1 WHERE original_entity_id=$2 AND revision=1',
      [first.receipt.operationId, independent.receipt.entityId])
    await save(command)
    const [original, , conflicted] = (await replay()).events
    expect(conflicted).toMatchObject({ outcome: 'unverified', reference: original.reference })
  })

  it.each([
    ['missing durable receipt', 'UPDATE logging_request_items SET receipt=NULL WHERE workout_id=$1'],
    ['missing saved revision', 'DELETE FROM activity_revisions WHERE original_entity_id=$1 AND revision=1'],
    ['foreign receipt owner', "UPDATE logging_request_items SET receipt=jsonb_set(receipt,'{userId}',to_jsonb($2::text)) WHERE workout_id=$1"],
    ['malformed snapshot identity', "UPDATE activity_revisions SET record=record - 'capture_revision' WHERE original_entity_id=$1 AND revision=1"],
  ])('reports unverified after a %s', async (_case, statement) => {
    const command = input()
    const first = await save(command)
    await inject(statement, statement.includes('$2') ? [first.receipt.entityId, other] : [first.receipt.entityId])
    // Depending on the corrupted evidence, the ordinary caller may recover a
    // result or receive its existing unconfirmed response. Neither decides the exported grade.
    await save(command).catch(() => undefined)
    const [original, incomplete] = (await replay()).events
    expect(incomplete).toMatchObject({ reference: original.reference, outcome: 'unverified' })
  })

  it('withholds confirmation when a creation snapshot conflicts with the correct canonical workout', async () => {
    const command = input()
    const first = await save(command)
    await inject("UPDATE activity_revisions SET record=jsonb_set(record,'{notes}',to_jsonb('different'::text)) WHERE original_entity_id=$1", [first.receipt.entityId])
    await save(command)
    const [original, changed] = (await replay()).events
    expect(changed).toMatchObject({ reference: original.reference, outcome: 'unverified' })
  })

  it('withholds confirmation when an amendment has advanced the canonical revision beyond the claimed creation', async () => {
    const command = input()
    const { receipt } = await save(command)
    await actor(owner)
    const principal = { ...policy, role: 'authenticated', subject: owner, expiresAt: Date.now() + 60_000 }
    const amend = createActivityRecordTool(async () => ({ principal, db: mcpOwnerClient(sql, owner).db }), policy, 'amend_workout')
    await amend.call({ requestId: randomUUID(), entityId: receipt.entityId, expectedRevision: 1,
      changes: { notes: 'later correction' }, provenance: { fields: { notes: command.provenance.fields.notes } } })
    await save(command)
    expect((await replay()).events.map(event => event.outcome)).toEqual(['verified', 'unverified'])
  })

  it('compares the persisted workout when the creation snapshot overlays a changed database value', async () => {
    const command = input()
    command.record.input_text = 'synthetic trigger qualifier'
    await sql.transaction(async tx => {
      await tx.exec('SET LOCAL ROLE NONE')
      await tx.exec(`CREATE FUNCTION test_workout_content_change() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN NEW.notes := 'changed during insert'; RETURN NEW; END $$;
        CREATE TRIGGER test_content_change BEFORE INSERT ON workouts FOR EACH ROW
        WHEN (NEW.input_text = 'synthetic trigger qualifier') EXECUTE FUNCTION test_workout_content_change()`)
    })
    const { receipt } = await save(command)
    const actual = await sql.query(`SELECT w.notes, r.record->>'notes' AS snapshot_notes FROM workouts w
      JOIN activity_revisions r ON r.workout_id=w.id AND r.revision=1 WHERE w.id=$1`, [receipt.entityId])
    expect(actual.rows).toEqual([{ notes: 'changed during insert', snapshot_notes: command.record.notes }])
    expect((await replay()).events[0].outcome).toBe('confirmed_mismatch')
  })

  it('compares omitted workout fields to the actual SQL defaults, including the empty tag array', async () => {
    const command = input(), { receipt } = await save(command)
    const defaults = await sql.query('SELECT tags, rpe, total_duration_min FROM workouts WHERE id=$1', [receipt.entityId])
    expect(defaults.rows).toEqual([{ tags: [], rpe: null, total_duration_min: null }])
    await inject("UPDATE workouts SET tags=ARRAY['unexpected'] WHERE id=$1", [receipt.entityId])
    await save(command)
    expect((await replay()).events.map(event => event.outcome)).toEqual(['verified', 'confirmed_mismatch'])
  })

  it('leaves a successful save intact and reports unverified when the evidence read reaches its abort deadline', async () => {
    const command = input()
    const db = mcpOwnerClient(sql, owner).db, original = db.from.bind(db)
    let aborted = false
    db.from = ((table: string) => {
      const query = original(table)
      if (table !== 'logging_requests') return query
      const select = query.select.bind(query)
      query.select = ((columns: string) => {
        if (!columns.includes('frozen_items')) return select(columns)
        let signal: AbortSignal
        const stalled = {
          eq: () => stalled,
          abortSignal(value: AbortSignal) { signal = value; return stalled },
          maybeSingle: () => new Promise((_, reject) => {
            signal.addEventListener('abort', () => { aborted = true; reject(signal.reason) }, { once: true })
          }),
        }
        return stalled
      }) as unknown as typeof query.select
      return query
    }) as typeof db.from
    expect((await save(command, owner, db)).state).toBe('saved')
    expect(aborted).toBe(true)
    expect((await replay()).events).toMatchObject([{ outcome: 'unverified', request_status: 'completed' }])
  }, 10_000)

  it('reuses a journal attempt after acknowledgement loss, rejects conflicting reuse and isolates environments', async () => {
    const scope = { owner, environment: 'controlled' as const }
    const observation = { operationId: randomUUID(), attemptId: randomUUID(), outcome: 'verified' as const, requestStatus: 'completed' as const,
      elapsedMs: 12, observedAt: new Date().toISOString() }
    let attempts = 0
    const loseAck = { async rpc(name: string, params: Record<string, unknown>) {
      const result = await service.rpc(name, params)
      expect(result.error).toBeNull()
      if (++attempts === 1) return { error: { message: 'lost acknowledgement' }, data: null, status: 0 }
      return result
    } }
    expect(await appendWorkoutOutcome(scope, observation, loseAck)).toBe(true)
    expect(attempts).toBe(2)
    const page = await replay()
    expect(page.events).toHaveLength(1)
    expect(await appendWorkoutOutcome(scope, { ...observation, elapsedMs: 13 }, service)).toBe(false)
    expect(await replay()).toEqual(page)
    vi.stubEnv('SOCIUS_WORKOUT_OUTCOME_ENVIRONMENT', 'production')
    try {
      expect((await GET(replayRequest('0'))).status).toBe(404)
      vi.stubEnv('VERCEL_ENV', 'production')
      expect((await replay('0')).events).toEqual([])
      const productionScope = { owner, environment: 'production' as const }
      expect(await appendWorkoutOutcome(productionScope, observation, service)).toBe(true)
      const separate = await replay('0')
      expect(separate.events[0].reference).not.toBe(page.events[0].reference)
    } finally {
      vi.stubEnv('SOCIUS_WORKOUT_OUTCOME_ENVIRONMENT', 'controlled')
      vi.stubEnv('VERCEL_ENV', '')
    }
    expect(await replay()).toEqual(page)
  })

  it('permits another authenticated athlete to save their own workout without a source observation or journal access', async () => {
    const command = input()
    const mine = await save(command)
    const savedByOther = await save(command, other)
    expect(savedByOther.receipt.entityId).not.toBe(mine.receipt.entityId)
    const visible = await sql.query('SELECT id FROM workouts WHERE id IN ($1,$2)', [mine.receipt.entityId, savedByOther.receipt.entityId])
    expect(visible.rows).toEqual([{ id: savedByOther.receipt.entityId }])
    await expect(sql.query('SELECT * FROM public.read_workout_save_outcomes($1,$2,$3,$4)', [owner, 'controlled', 0, 100])).rejects.toMatchObject({ code: '42501' })
    const unauthorized = await readWorkoutOutcomes(replayRequest(startCursor, 10, 'incorrect'), service)
    expect(unauthorized.status).toBe(401)
    expect((await replay()).events).toHaveLength(1)
  })
})