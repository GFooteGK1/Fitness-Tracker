import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { expect, it, vi } from 'vitest'
import { createCoachingContextMcpServer } from '@/app/lib/coach/coaching-context-mcp'
import { mondayFor, weekDate } from '@/app/lib/coach/chat-training-week'
import { readMonthlyTrainingAdherence } from '@/app/lib/coach/monthly-training-adherence'
import { lifecycleIds, sourceClient, supervisedLifecycleFixture } from './supervised-lifecycle-fixture'
import { sqlFile } from './fixture'

const policy = { clientId: 'synthetic', resource: 'https://test.invalid/api/mcp', issuer: 'https://test.invalid' }
const review = 'review_training_week', save = 'save_training_week_draft', activate = 'activate_training_week'
function plan(start: string, effective: string) {
  return { title: 'Power and recovery', rationale: 'Repeat the last comfortable dose.',
    days: Array.from({ length: 7 }, (_, i) => {
      const date = weekDate(start, i)
      const kind = date < effective ? 'prior' : i === 6 ? 'rest' : i === 2 ? 'recovery' : 'training'
      const off = kind === 'rest' || kind === 'prior'
      return { date, kind, title: off ? kind : 'Controlled ride', minutes: off ? 0 : 30,
        work: off ? [] : ['Bike 30 min continuously at RPE 3'], guidance: 'Stop if uncomfortable.' }
    }) }
}

it('saves, revises, reviews and activates only the exact owned week across fresh chat clients', async () => {
  const f = await supervisedLifecycleFixture(true, true, true)
  const { db } = f
  const { owner, foreign } = lifecycleIds
  let subject = owner
  async function connect(enabled = true) {
    const server = createCoachingContextMcpServer(async () => ({
      principal: { ...policy, subject, role: 'authenticated', expiresAt: Date.now() + 60000 },
      db: sourceClient(db, subject),
    }), policy, { activityEnabled: true, todayEnabled: true, writesEnabled: enabled,
      createDraftStorageClient: () => sourceClient(db, subject, 'service_role') })
    const client = new Client({ name: 'synthetic', version: '1' })
    const [a,b] = InMemoryTransport.createLinkedPair()
    await server.connect(b)
    await client.connect(a)
    return client
  }
  const client = await connect()
  const reopened = await connect()
  const closed = await connect(false)
  async function call(name: string, args: Record<string, unknown>, error = false, chat = client) {
    const r = await chat.callTool({name, arguments: args})
    expect(Boolean(r.isError), JSON.stringify(r.content).slice(0,300)).toBe(error)
    return r.structuredContent as Record<string, unknown>
  }
  try {
    for (const file of ['20260926120000_workout_save_recovery','20261022164908_activity_measurement_corrections',
      '20261122002519_coach_daily_checkins','20261122135004_coach_daily_checkin_ratings','20261126132624_coach_daily_session_draft',
      '20261221151500_daily_programming','20261222133000_chat_training_weeks']) {
      await db.exec(sqlFile('supabase/migrations/' + file + '.sql'))
    }
    await db.exec('BEGIN')
    const today = await f.scalar<string>("SELECT (clock_timestamp() AT TIME ZONE 'UTC')::date::text AS value")
    const start = weekDate(mondayFor(today), 7)
    const scope = { startsOn: start, timezone: 'UTC' }
    const names = (await client.listTools()).tools.map(t => t.name)
    const savePlan = 'save_training_week'
    expect(names).toEqual(expect.arrayContaining([review, save, activate, savePlan]))
    expect((await closed.listTools()).tools.map(t => t.name)).not.toContain(savePlan)
    expect(client.getInstructions()).toContain('save or approve the exact plan shown')
    expect((await closed.listTools()).tools.map(t => t.name)).not.toContain(activate)
    await expect(closed.callTool({ name: activate, arguments: scope })).rejects.toThrow(/Unknown tool/)
    const initial = await call(review, scope)
    expect(initial).toMatchObject({ status: 'empty', blocked: null, basis: { version: 0, effectiveFrom: start } })
    const first = { ...scope, requestId: randomUUID(), basis: initial.basis, week: plan(start,start) }
    const saved = await call(save, first)
    expect(saved).toMatchObject({ status: 'draft', version: 1 })
    expect(saved).not.toHaveProperty('revision')
    expect(await call(save, first)).toEqual(saved)
    await call(save, { ...first, week: { ...first.week, title: 'Changed replay' } }, true)
    const a = await call(review, scope, false, reopened)
    expect(a.week).toEqual(first.week)
    const acceptance = { ...scope, revision: a.revision, athleteApproved: true }
    await call(activate, { ...acceptance, athleteApproved: false }, true)
    const edit = { ...first, requestId: randomUUID(), basis: a.basis, week: { ...first.week, title: 'Updated week' } }
    await call(savePlan, { ...edit, athleteApproved: true }, true)
    expect(await call(review, scope)).toEqual(a)
    await call(save, edit)
    await call(activate, acceptance, true)
    await call(save, { ...edit, requestId: randomUUID() }, true)
    const b = await call(review, scope)
    const accept = { ...acceptance, revision: b.revision }
    subject = foreign
    expect(await call(review, scope)).toMatchObject({ status: 'empty' })
    await call(activate, accept, true)
    expect((await sourceClient(db,foreign).from('chat_training_weeks').select('revision')).data).toEqual([])
    const reviewed = { ...first, requestId: randomUUID(), basis: (await call(review, scope)).basis }
    await call(savePlan, reviewed, true)
    await call(savePlan, { ...reviewed, athleteApproved: false }, true)
    expect(await call(review, scope)).toMatchObject({ status: 'empty' })
    const approved = { ...reviewed, athleteApproved: true }
    const activated = await call(savePlan, approved)
    expect(activated).toMatchObject({ status: 'accepted', week: reviewed.week, requestId: reviewed.requestId,
      effectiveFrom: start, activatedAt: expect.any(String), basis: { version: 1 } })
    expect(await call(review, scope, false, reopened)).toEqual(activated)
    expect(await call(savePlan, approved, false, reopened)).toEqual(activated)
    await call(savePlan, { ...approved, week: edit.week }, true)
    expect(await call(review, scope)).toEqual(activated)
    subject = owner
    const context = async () => (await call('get_coaching_context',{days:1,tzOffset:0})).context
    expect(await context()).toMatchObject({acceptedProgramming:{plan:{id:lifecycleIds.base}}})
    const result = await call(activate, accept, false, reopened)
    expect(result).toMatchObject({ status: 'accepted', revision: b.revision, week: edit.week })
    expect(await call(activate, accept)).toEqual(result)
    expect(await context()).toMatchObject({acceptedProgramming:{plan:{id:lifecycleIds.base}}})
    await call(save, { ...edit, requestId: randomUUID(), basis:b.basis }, true)
    await f.actor(owner)
    expect(await f.scalar("SELECT count(*)::int AS value FROM chat_training_weeks WHERE activated_at IS NOT NULL")).toBe(1)
    vi.useFakeTimers({ toFake: ['Date'] })
    const open = async (date: string) => {
      vi.setSystemTime(date+'T12:00:00Z')
      const r = await reopened.callTool({name:'open_socius_today',arguments:{tzOffset:0}})
      expect(r.isError, JSON.stringify(r.content).slice(0,180)).not.toBe(true)
      return r._meta?.today
    }
    expect(await open(start)).toMatchObject({schedule:{status:'planned',programTitle:'Updated week'},
      currentWeek:{status:'accepted',startsOn:start,days:expect.arrayContaining([
        expect.objectContaining({date:start,details:['30 min','Bike 30 min continuously at RPE 3']}),
        {date:weekDate(start,6),status:'rest',title:'rest',focus:'Stop if uncomfortable.'}])}})
    expect(await context()).toMatchObject({acceptedProgramming:{plan:{id:b.revision,plan_mode:'chat_week'}}})
    expect(await open(weekDate(start,6))).toMatchObject({schedule:{status:'rest'}})
    const end = weekDate(start,6)
    expect(await readMonthlyTrainingAdherence(sourceClient(db,owner), owner, start, end, end)).toMatchObject({
      status: 'available', totals: { acceptedPlanDays: 7, chatSessionsThroughDate: 6, completedLinked: 0 },
      followThrough: { sessionsDueForReview: 0, recordedCompletionRatio: null },
    })
    expect(await open(weekDate(start,7))).toMatchObject({schedule:{status:'none'}})
    vi.useRealTimers()
    const current = { ...scope, startsOn: mondayFor(today) }
    await db.exec('RESET ROLE; SAVEPOINT existing_today')
    await db.query(`INSERT INTO coach_memories(user_id,memory_key,kind,version,content,idempotency_key,confirmed_at,review_after)
      VALUES($1,'training_constraints','constraint',1,$2,$3,now()-interval '2 days',now()-interval '1 day')`,
    [owner, { constraints: 'Review needed.', constraintKinds: [] }, randomUUID()])
    expect(await call(review,current)).toMatchObject({ blocked: 'review_requirements' })
    await call(savePlan, { ...first, athleteApproved: true, ...current, requestId: randomUUID(),
      basis: (await call(review, current)).basis, week: plan(current.startsOn, today) }, true)
    expect(await call(review, current)).toMatchObject({ status: 'empty' })
    await db.exec('ROLLBACK TO existing_today')
    await db.query(`INSERT INTO coach_daily_checkins(user_id,local_date,stress,fatigue,sleep,soreness,motivation,session_draft)
      VALUES($1,$2,'usual','usual','usual','usual','usual',$3)`, [owner, today, { date: today, revision: randomUUID(),
      draft: { date: today, dayType: 'rest', warmUp: [], mainWork: [], supportingWork: [], cooldown: [] }, editFeedback: [] }])
    const preserved = { basis: { effectiveFrom: weekDate(today,1) } }
    expect(await call(review,current)).toMatchObject(preserved)
    await db.exec('ROLLBACK TO existing_today')
    await db.query(`INSERT INTO workouts(user_id,workout_date,input_text,blocks,execution_status)
      VALUES($1,$2,'Standalone','[]','completed')`, [owner,today])
    expect(await call(review,current)).toMatchObject(preserved)
    await db.exec('ROLLBACK TO existing_today')
    const state = await call(review,current)
    const draft = { ...current, basis:state.basis, requestId:randomUUID(), week:plan(current.startsOn,today) }
    await call(save,draft)
    const stale = await call(review,current)
    await db.exec('RESET ROLE')
    await db.query('INSERT INTO coach_context_revisions(user_id,revision) VALUES($1,1) ON CONFLICT(user_id) DO UPDATE SET revision=coach_context_revisions.revision+1',[owner])
    await call(activate,{...current,revision:stale.revision,athleteApproved:true},true)
    expect(await call(review,current)).toMatchObject({status:'stale'})
    subject = foreign
    const noProgram = await call(review,current)
    expect(noProgram).toMatchObject({blocked:null, basis:{basePlanId:null}})
    await call(save,{...draft,requestId:randomUUID(),basis:noProgram.basis})
    const independent = await call(review,current)
    await call(activate,{...current,revision:independent.revision,athleteApproved:true})
    expect(await context()).toMatchObject({acceptedProgramming:{plan:{id:independent.revision},chatSafetyBase:null}})
    subject = owner
    expect(await f.scalar("SELECT has_table_privilege('authenticated','public.chat_training_weeks','UPDATE') AS value")).toBe(false)
    expect(await f.scalar("SELECT has_function_privilege('authenticated','public.chat_training_week(uuid,date,text,text,uuid,jsonb,jsonb,uuid)','EXECUTE') AS value")).toBe(false)
  } finally {
    vi.useRealTimers()
    await Promise.all([client.close(),reopened.close(),closed.close()])
    await db.exec('ROLLBACK; RESET ROLE')
    await db.close()
  }
},60000)
