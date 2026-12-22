import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createCoachingContextMcpServer } from '@/app/lib/coach/coaching-context-mcp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { findAssessmentDefinition } from '@/app/lib/coach/adaptive-programming-contracts'
import { createCoachingContextTool, type AuthorizedContextRequest } from '@/app/lib/coach/coaching-context-tool'
import { createCorrectLinkedCoachingGoalTool } from '@/app/lib/coach/linked-coaching-goal-tool'
import { createCoachingRequirementTools } from '@/app/lib/coach/coaching-requirement-tools'
import { sqlFile } from './fixture'
import { lifecycleIds, sourceClient, supervisedLifecycleFixture } from './supervised-lifecycle-fixture'

const { reviewer: owner, foreign } = lifecycleIds
const policy = { clientId: 'synthetic', issuer: 'https://auth.invalid', resource: 'https://coach.invalid' }
const principal = (subject: string) => ({ ...policy, subject, role: 'authenticated', expiresAt: Date.now() + 60_000 })
const straightBar = 'Separate April 2027 straight-bar deadlift goal of 500 lb.'
const oldSummary = 'September APEX Pull goal of 20+ reps at 405 lb'
const correction = {
  goalId: 'goal:apex-pull', targetRepetitions: 30, loadLb: 405, durationSeconds: 60,
  eventOpening: 'APEX near my 55th birthday in April 2027', replacementOpening: 'APEX Austin on March 20, 2027',
  primaryClause: '20+ trap-bar reps at 405 lb', replacementClause: '30+ high-handle trap-bar deadlift reps at 405 lb in 60 seconds',
  statement: 'APEX Austin, March 20, 2027. Pull 30+ high-handle trap-bar deadlift reps at 405 lb in 60 seconds. Athlete-reported simulation baseline of 23 reps.',
  targetDate: '2027-03-20', variation: 'high-handle trap-bar deadlift', unsupportedReason: 'No automated high-handle trap-bar assessment established.',
}
const primary = (updated: boolean) => ({
  goal: `Prepare for ${updated ? correction.replacementOpening : correction.eventOpening} and aim for speed, ${updated ? correction.replacementClause : correction.primaryClause}, plus another goal. ${straightBar}`,
  primaryDomain: 'strength', secondaryGoals: [straightBar],
})
function intent(updated = false, confirmedAt = '2026-09-14T00:00:00.000Z') {
  const definition = findAssessmentDefinition('strength.repetition_capacity')!
  const protocol = { assessmentDefinition: { id: definition.id, version: definition.version },
    protocol: { id: definition.protocol.id, version: definition.protocol.version } }
  const date = updated ? correction.targetDate : null
  const common = { kind: 'performance_outcome', status: 'active', schemaVersion: 1, source: { kind: 'athlete_confirmed', confirmedAt } }
  return {
    schemaVersion: 1, confirmedAt, priorityOrder: ['goal:apex-pull', 'goal:sprint', 'goal:straight-bar'],
    event: { name: (updated ? correction.replacementOpening : correction.eventOpening) + ' — score well',
      date, goalIds: ['goal:apex-pull', 'goal:sprint'] },
    outcomes: [{
      goal: { ...common, id: 'goal:apex-pull', priority: 'primary', requiredQualityIds: ['strength_endurance'],
        statement: updated ? correction.statement : 'APEX Austin April 2027. Pull at 405 lb in 2 minutes.',
        targetDate: date, target: { ...protocol, role: 'target', comparison: 'at_least',
          metric: { metricId: 'strength.repetitions', value: 30, unit: 'repetitions' } } },
      measurement: { ...protocol, metricId: 'strength.repetitions', unit: 'repetitions' },
      domain: 'strength', capability: { status: 'unsupported', reason: updated ? correction.unsupportedReason : 'Competition trap-bar handle setup is unconfirmed.' },
      baseline: { status: 'unknown' },
      binding: { movementId: 'barbell_deadlift', distance: null, equipmentIds: [], variation: updated ? correction.variation : 'APEX trap-bar deadlift',
        assessmentContext: { repetitions: null, externalLoad: { value: 405, unit: 'lb' },
          duration: { value: updated ? 60 : 120, unit: 's' }, techniqueModifiers: [], environmentModifiers: [] } },
    }, ...['sprint', 'straight-bar'].map(id => ({
      goal: { ...common, id: 'goal:' + id, statement: id === 'sprint' ? 'Sprint well' : straightBar, priority: 'secondary',
        requiredQualityIds: ['maximal_strength'], target: null, targetDate: null },
      domain: 'strength', measurement: null, capability: { status: 'unsupported', reason: 'No verified protocol supplied.' },
      binding: { movementId: null, distance: null, equipmentIds: [], variation: null }, baseline: { status: 'unknown' },
    }))],
  }
}
const constraints = { constraints: correction.statement, constraintKinds: [] }
const revision = (version: number) => ({ id: randomUUID(), version, status: 'confirmed' })
const expected = { training_intent: revision(3), primary_goal: revision(6), training_constraints: revision(21) }
const request = { requestId: randomUUID(), expected }

describe('linked timed goal correction under disposable PostgreSQL owner claims', () => {
  let f: Awaited<ReturnType<typeof supervisedLifecycleFixture>>
  beforeAll(async () => {
    f = await supervisedLifecycleFixture(true, true, true)
    for (const name of ['20261005120000_first_reviewed_designation', '20261005130000_first_reviewed_candidates',
      '20261123130203_mcp_coaching_requirements']) await f.db.exec(sqlFile('supabase/migrations/' + name + '.sql'))
    // Seed a separate owner with an accepted September v4. Leave the fixture's existing program intact.
    const program = randomUUID(), plan = randomUUID(), direction = { goalSummary: oldSummary }
    await f.db.query(`INSERT INTO training_programs(id,user_id,title,goal_summary,direction,start_date,end_date,status,program_mode)
      VALUES($1,$2,'September',$3,$4,'2026-09-14','2026-09-20','draft','rolling_weekly')`,
    [program, owner, oldSummary, JSON.stringify(direction)])
    await f.db.query(`INSERT INTO training_plan_versions(id,program_id,user_id,version,status,accepted_at,reference_version,
      policy_version,plan_mode,window_start,window_end,sequence_number,intent,input_snapshot)
      VALUES($1,$2,$3,4,'accepted','2026-09-14','fixture','fixture','rolling_weekly','2026-09-14','2026-09-20',1,$4,'{}')`,
    [plan, program, owner, JSON.stringify({ horizon_weeks: 1, weekly_plan: { directionSnapshot: direction } })])
    await f.db.query("UPDATE training_programs SET status='active',active_plan_version_id=$1 WHERE id=$2", [plan, program])
    const values = { training_intent: intent(), primary_goal: primary(false), training_constraints: constraints }
    for (const key of Object.keys(expected) as (keyof typeof expected)[]) {
      await f.db.query(`INSERT INTO coach_memories(id,user_id,memory_key,kind,version,content,idempotency_key)
        VALUES($1,$2,$3,$4,$5,$6,$7)`, [expected[key].id, owner, key,
        key === 'training_constraints' ? 'constraint' : 'goal', expected[key].version, JSON.stringify(values[key]), randomUUID()])
    }
    await f.db.exec(sqlFile('supabase/migrations/20261220224700_linked_coaching_goal.sql'))
    await f.db.exec(sqlFile('supabase/migrations/20261222133000_chat_training_weeks.sql'))
  }, 30_000)
  afterAll(async () => { await f?.db.close() })
  function tool(subject = owner, db = sourceClient(f.db, subject)) {
    return createCorrectLinkedCoachingGoalTool(async () => ({ principal: principal(subject), db }), policy)
  }
  async function audit() {
    return f.scalar(`SELECT jsonb_build_object(
      'versions',(SELECT jsonb_agg(version ORDER BY version) FROM coach_memories WHERE user_id=$1),
      'receipts',(SELECT count(*) FROM coach_mcp_requirement_receipts WHERE user_id=$1),
      'reviews',(SELECT count(*) FROM coach_memory_review_events WHERE user_id=$1),
      'foreign',(SELECT count(*) FROM coach_memories WHERE user_id=$2)
    ) AS value`, [owner, foreign])
  }
  async function protectedRows() {
    return f.scalar(`SELECT jsonb_build_object(
      'programs',(SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM training_programs p),
      'plans',(SELECT jsonb_agg(to_jsonb(v) ORDER BY v.id) FROM training_plan_versions v),
      'sessions',(SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM prescribed_sessions s),
      'constraints',(SELECT to_jsonb(m) FROM coach_memories m WHERE memory_key='training_constraints')
    ) AS value`)
  }
  const authorize = async () => ({ principal: principal(owner), db: sourceClient(f.db, owner) })
  function readContext() {
    return transaction(async () => (await createCoachingContextTool(authorize, policy).call({ tzOffset: 360 })).structuredContent.context)
  }
  function readProfile() {
    return transaction(async () => (await createCoachingRequirementTools(authorize, policy).read.call({})).structuredContent.profile)
  }
  async function transaction<T>(action: () => Promise<T>) {
    await f.db.exec('BEGIN')
    try {
      const value = await action()
      await f.db.exec('COMMIT')
      return value
    } catch (error) {
      await f.db.exec('ROLLBACK')
      throw error
    }
  }
  it('restricts the invoker function and rejects owner, revision, binding, and wording mismatches', async () => {
    const before = await audit()
    expect(await f.scalar(`SELECT jsonb_build_array(prosecdef,has_function_privilege('anon',oid,'execute'),
      has_function_privilege('authenticated',oid,'execute'),has_function_privilege('service_role',oid,'execute')) AS value
      FROM pg_proc WHERE proname='correct_linked_coaching_goal'`)).toEqual([false, false, true, false])
    await transaction(async () => {
      await expect(tool(foreign).call(request)).rejects.toMatchObject({ status: 409 })
      await expect(tool(owner, sourceClient(f.db, foreign)).call(request)).rejects.toMatchObject({ status: 401 })
      await expect(tool().call({ ...request, userId: owner })).rejects.toMatchObject({ status: 400 })
      for (const [key, seen] of Object.entries(expected)) {
        await expect(tool().call({ ...request, expected: { ...expected, [key]: { ...seen, version: seen.version + 1 } } }))
          .rejects.toMatchObject({ status: 409 })
      }
      await expect(tool().call({ ...request, expected: { ...expected, primary_goal: revision(6) } }))
        .rejects.toMatchObject({ status: 409 })
      for (const patch of [{ primaryClause: straightBar }, { replacementClause: correction.primaryClause },
        { durationSeconds: 120 }, { targetDate: '2027-04-01' }, { replacementOpening: '🟢'.repeat(77) },
        { goalId: 'goal:straight-bar' }, { loadLb: 400 }, { targetRepetitions: 20 },
        { eventOpening: 'not found' }, { primaryClause: 'lb' }, { movementId: 'new' }]) {
        await expect(tool().call({ ...request, correction: { ...correction, ...patch } })).rejects.toMatchObject({ status: 400 })
      }
    })
    expect(await audit()).toEqual(before)
  })
  it('checks the actual owner revisions and bindings in SQL independently of the tool', async () => {
    const before = await audit()
    await f.db.exec('BEGIN')
    try {
      const rpc = (seen = expected) => sourceClient(f.db, owner).rpc('correct_linked_coaching_goal', {
        p_request_id: request.requestId, p_expected: seen,
      })
      expect((await rpc({ ...expected, training_constraints: revision(21) })).error).toMatchObject({ code: '40001' })
      for (const [path, value] of [['goal,statement', JSON.stringify(straightBar)],
        ['binding,assessmentContext,duration,value', '60'], ['binding,equipmentIds', '["barbell"]'],
        ['binding,assessmentContext,techniqueModifiers', '["changed"]'], ['goal,targetDate', '"2027-04-01"']]) {
        await f.db.exec('RESET ROLE; SAVEPOINT wrong_binding')
        await f.db.query(`UPDATE coach_memories SET content=jsonb_set(content,'{outcomes,0,${path}}',$1)
          WHERE memory_key='training_intent' AND user_id=$2`, [value, owner])
        expect((await rpc()).error).toMatchObject({ code: '22023' })
        await expect(tool().call(request)).rejects.toMatchObject({ status: 409 })
        await f.db.exec('ROLLBACK TO SAVEPOINT wrong_binding; RELEASE SAVEPOINT wrong_binding')
      }
      await f.db.exec('RESET ROLE')
      expect(await audit()).toEqual(before)
    } finally { await f.db.exec('ROLLBACK') }
  })
  it.each(['120+ reps', 'extended year', 'different event', 'missing Austin source', 'similar city'])(
    'rejects an unapproved near match in the tool and owner RPC: %s', async variant => {
      const before = await audit()
      const legacy = primary(false), original = intent(), source = { ...constraints }
      if (variant === '120+ reps') legacy.goal = legacy.goal.replace('20+ trap-bar', '120+ trap-bar')
      if (variant === 'extended year') legacy.goal = legacy.goal.replace('April 2027', 'April 20278')
      if (variant === 'different event') {
        legacy.goal = legacy.goal.replace(correction.eventOpening, 'APEX Boston in April 2027')
        original.event.name = original.event.name.replace(correction.eventOpening, 'APEX Boston in April 2027')
      }
      if (variant === 'missing Austin source') source.constraints = source.constraints.replace('Austin', 'Boston')
      if (variant === 'similar city') source.constraints = source.constraints.replace('Austin', 'Austinville')
      await f.db.exec('BEGIN')
      try {
        for (const [key, content] of Object.entries({ primary_goal: legacy, training_intent: original, training_constraints: source })) {
          await f.db.query('UPDATE coach_memories SET content=$1 WHERE user_id=$2 AND memory_key=$3',
            [JSON.stringify(content), owner, key])
        }
        await expect(tool().call(request)).rejects.toMatchObject({ status: 409 })
        const result = await sourceClient(f.db, owner).rpc('correct_linked_coaching_goal', {
          p_request_id: request.requestId, p_expected: expected,
        })
        expect(result.error).toMatchObject({ code: '22023' })
        await f.db.exec('RESET ROLE')
        expect(await audit()).toEqual(before)
      } finally { await f.db.exec('ROLLBACK') }
    })
  it('rolls back when a concurrent-style review withdraws the constraints between saves', async () => {
    const before = await audit()
    await f.db.exec('BEGIN')
    try {
      await f.db.exec(`CREATE FUNCTION withdraw_constraints() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          PERFORM public.review_coach_memory(
            (SELECT id FROM public.coach_memories WHERE user_id=NEW.user_id AND memory_key='training_constraints'),
            'withdrawn','Synthetic withdrawal','synthetic-review-request');
          RETURN NEW;
        END $$;
        CREATE TRIGGER withdraw_constraints BEFORE INSERT ON coach_memories FOR EACH ROW
          WHEN (NEW.memory_key='primary_goal') EXECUTE FUNCTION withdraw_constraints();`)
      await expect(tool().call(request)).rejects.toMatchObject({ status: 409 })
      await f.db.exec('RESET ROLE')
      expect(await audit()).toEqual(before)
      expect(await f.scalar('SELECT status AS value FROM coach_memories WHERE id=$1', [expected.training_constraints.id])).toBe('confirmed')
    } finally { await f.db.exec('ROLLBACK') }
  })
  it('respects the coaching write pause before any new save', async () => {
    const before = await audit()
    await f.db.exec('UPDATE coaching_write_control SET paused=true')
    try {
      await expect(transaction(() => tool().call(request))).rejects.toMatchObject({ status: 503, message: expect.stringContaining('paused') })
      expect(await audit()).toEqual(before)
    } finally { await f.db.exec('UPDATE coaching_write_control SET paused=false') }
  })
  it('refuses to treat a standalone intent save as a partially completed pair', async () => {
    const before = await audit()
    await f.db.exec('BEGIN')
    try {
      const solo = await sourceClient(f.db, owner).rpc('save_mcp_coaching_requirement', {
        p_request_id: request.requestId, p_memory_key: 'training_intent', p_expected: expected.training_intent, p_content: intent(true),
      })
      expect(solo.error).toBeNull()
      await expect(tool().call(request)).rejects.toMatchObject({ status: 400 })
      await f.db.exec('RESET ROLE')
      expect(await audit()).toEqual({ versions: [3, 4, 6, 21], reviews: 1, receipts: 1, foreign: 0 })
    } finally { await f.db.exec('ROLLBACK') }
    expect(await audit()).toEqual(before)
  })
  it('aborts the whole RPC if the persisted companion content differs', async () => {
    const before = await audit()
    await f.db.exec('BEGIN')
    try {
      await f.db.exec(`CREATE FUNCTION change_companion() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN NEW.content := '{"goal":"Unexpected goal"}'; RETURN NEW; END $$;
        CREATE TRIGGER change_companion BEFORE INSERT ON coach_memories FOR EACH ROW
          WHEN (NEW.memory_key='primary_goal') EXECUTE FUNCTION change_companion();`)
      const result = await sourceClient(f.db, owner).rpc('correct_linked_coaching_goal', {
        p_request_id: request.requestId, p_expected: expected,
      })
      expect(result.error).toMatchObject({ code: '55000' })
      await f.db.exec('RESET ROLE')
      expect(await audit()).toEqual(before)
    } finally { await f.db.exec('ROLLBACK') }
  })
  it('rolls back a forced failure after the first save, commits once and replays both verified revisions', async () => {
    const before = { versions: [3, 6, 21], reviews: 0, receipts: 0, foreign: 0 }
    const untouched = await protectedRows()
    const original = await readContext()
    const previousProfile = await readProfile()
    expect(previousProfile).toMatchObject({ training_intent: { expected: expected.training_intent },
      primary_goal: { expected: expected.primary_goal }, training_constraints: { expected: expected.training_constraints } })
    expect(original.requirements.primary_goal.value).toEqual(primary(false))
    expect(original.requirements.training_intent.value).toMatchObject({ event: { date: null } })
    await f.db.exec(`CREATE FUNCTION fail_after_intent() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF EXISTS(SELECT 1 FROM public.coach_mcp_requirement_receipts r JOIN public.coach_memories m ON m.id=r.memory_id
          WHERE m.user_id=NEW.user_id AND m.version=4 AND m.memory_key='training_intent') THEN
          RAISE EXCEPTION 'forced after intent' USING ERRCODE='P0001';
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER fail_linked_goal BEFORE INSERT ON coach_memories FOR EACH ROW
        WHEN (NEW.memory_key='primary_goal') EXECUTE FUNCTION fail_after_intent();`)
    await transaction(async () => {
      const result = await sourceClient(f.db, owner).rpc('correct_linked_coaching_goal', {
        p_request_id: request.requestId, p_expected: expected,
      })
      expect(result.error).toMatchObject({ code: 'P0001', message: 'forced after intent' })
    })
    expect(await audit()).toEqual(before)
    expect(await readProfile()).toEqual(previousProfile)
    expect((await readContext()).requirements).toEqual(original.requirements)
    await f.db.exec('DROP TRIGGER fail_linked_goal ON coach_memories')
    const save = () => transaction(() => tool().call(request))
    const result = await save()
    const { saved } = result.structuredContent
    const goal = intent(true, String(saved.training_intent.value.confirmedAt))
    expect(saved.training_intent).toMatchObject({ version: 4, value: goal })
    expect(saved.primary_goal).toMatchObject({ version: 7, value: primary(true) })
    const committed = { versions: [3, 4, 6, 7, 21], reviews: 2, receipts: 1, foreign: 0 }
    expect(await audit()).toEqual(committed)
    await transaction(async () => {
      const server = createCoachingContextMcpServer(async () => ({ principal: principal(owner), db: sourceClient(f.db, owner) }),
        policy, { todayEnabled: true, coachingRequirementsEnabled: true, writesEnabled: true })
      const client = new Client({ name: 'synthetic-replay', version: '1' })
      const [a, b] = InMemoryTransport.createLinkedPair()
      try {
        await server.connect(b)
        await client.connect(a)
        const name = 'correct_linked_coaching_goal'
        expect((await client.listTools()).tools.find(t => t.name === name)).toMatchObject({
          annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
        })
        expect((await client.callTool({ name, arguments: request })).structuredContent).toEqual({ saved })
      } finally {
        await client.close()
        await server.close()
      }
    })
    expect(await audit()).toEqual(committed)
    await f.db.exec('UPDATE coaching_write_control SET paused=true')
    expect(await save()).toEqual(result)
    await expect(transaction(() => tool().call({ ...request, correction: { ...correction, durationSeconds: 61 } })))
      .rejects.toMatchObject({ status: 400 })
    await expect(transaction(() => tool().call({ ...request, requestId: randomUUID() }))).rejects.toMatchObject({ status: 409 })
    expect(await audit()).toEqual(committed)
    const current = await readContext()
    expect(await readProfile()).toMatchObject({
      training_intent: { status: 'current', value: goal, expected: { id: saved.training_intent.id, version: 4, status: 'confirmed' } },
      primary_goal: { status: 'current', value: primary(true), expected: { id: saved.primary_goal.id, version: 7, status: 'confirmed' } },
      training_constraints: { value: constraints, expected: expected.training_constraints },
    })
    expect(current.requirements.training_intent.value).toEqual(goal)
    expect(current.requirements.primary_goal.value).toEqual(primary(true))
    expect(current.requirements.training_constraints).toEqual(original.requirements.training_constraints)
    expect(current.acceptedProgramming).toEqual(original.acceptedProgramming)
    expect(current.acceptedProgramming).toMatchObject({ program: { goal_summary: oldSummary }, plan: {
      version: 4, window_start: '2026-09-14', window_end: '2026-09-20', intent: { weeklySummary: { direction: { goalSummary: oldSummary } } },
    } })
    expect(await protectedRows()).toEqual(untouched)
    // A receipt identifies the original pair even when the athlete changes their legacy goal later.
    await f.db.exec('UPDATE coaching_write_control SET paused=false')
    await transaction(async () => {
      await f.actor(owner)
      await f.scalar('SELECT replacement_version AS value FROM correct_coach_memory_with_review($1,$2,$3)',
        [saved.primary_goal.id, JSON.stringify({ goal: 'Later approved goal' }), randomUUID()])
    })
    expect(await save()).toEqual(result)
    expect(await readProfile()).toMatchObject({ primary_goal: { expected: { version: 8 }, value: { goal: 'Later approved goal' } } })
    expect(await audit()).toEqual({ ...committed, versions: [3, 4, 6, 7, 8, 21], reviews: 3 })
  }, 30_000)
  it('never confirms a mismatched or incomplete receipt', async () => {
    await transaction(async () => {
      const db = sourceClient(f.db, owner)
      const bad = { ...db, rpc: async () => ({ data: { primary_goal: { userId: foreign } } }) } as unknown as AuthorizedContextRequest['db']
      await expect(tool(owner, bad).call(request)).rejects.toMatchObject({ status: 503 })
      const original = await db.rpc('correct_linked_coaching_goal', { p_request_id: request.requestId, p_expected: expected })
      const altered = structuredClone(original.data)
      altered.primary_goal.content.secondaryGoals = []
      const changed = { ...db, rpc: async () => ({ data: altered }) } as unknown as AuthorizedContextRequest['db']
      await expect(tool(owner, changed).call(request)).rejects.toMatchObject({ status: 503 })
    })
  })
})
