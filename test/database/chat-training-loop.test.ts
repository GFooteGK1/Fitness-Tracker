import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { expect, it, vi } from 'vitest'
import { createCoachingContextMcpServer } from '@/app/lib/coach/coaching-context-mcp'
import { lifecycleIds, sourceClient, supervisedLifecycleFixture } from './supervised-lifecycle-fixture'
import { sqlFile } from './fixture'

it('accepts only a reviewed week, records actuals once, and reads the linked completion on Today and in the month', async () => {
  // Use Tuesday's fixed-rep bench session. Monday has an optional tail,
  // so it cannot support a prescribed vs reported comparison.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime('2026-12-15T19:00:00Z')
  const start = '2026-12-14'
  const f = await supervisedLifecycleFixture(true, true, false, start, '2026-12-13T19:00:00Z')
  const { owner, foreign } = lifecycleIds
  const { db } = f
  let subject = owner
  const calls: string[] = []
  const policy = { clientId: 'synthetic', resource: 'https://test.invalid/api/mcp', issuer: 'https://test.invalid' }
  vi.stubEnv('COACH_SUPERVISED_PROGRAMMING_ENABLED', 'true')
  const server = createCoachingContextMcpServer(async () => ({
    principal: { ...policy, subject, role: 'authenticated', expiresAt: Date.now() + 60000 },
    db: sourceClient(db, subject, 'authenticated', calls),
  }), policy, { activityEnabled: true, todayEnabled: true, writesEnabled: true })
  const client = new Client({ name: 'synthetic-owner', version: '1' })
  const [a,b] = InMemoryTransport.createLinkedPair()
  const invoke = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args })
  async function call(name: string, args: Record<string, unknown>) {
    const r = await invoke(name, args)
    expect(r.isError, name + ': ' + JSON.stringify(r.content).slice(0,200)).not.toBe(true)
    return r.structuredContent as Record<string, unknown>
  }
  try {
    await db.exec(sqlFile('supabase/migrations/20260930040000_supervised_resource_scope.sql'))
    await db.exec(sqlFile('supabase/migrations/20261222133000_chat_training_weeks.sql'))
    await db.exec('BEGIN')
    await f.actor()
    await f.scalar('SELECT get_coach_context_revision() AS value')
    const enrollment = await f.enrollment()
    await f.anchor()
    const candidate = await f.prepare(enrollment)
    await f.register(candidate)
    const { proposalId, key, planVersionId } = await f.issue(candidate)
    await server.connect(b)
    await client.connect(a)
    const read = 'get_reviewed_training'
    subject = foreign
    expect((await invoke(read, { proposalId })).isError).toBe(true)
    subject = owner
    const context = await call('get_coaching_context', { days: 7, tzOffset: 0 })
    expect(JSON.stringify(context)).toContain(proposalId)
    const proposed = await call(read, { proposalId })
    expect(proposed).toMatchObject({ proposalId, requestId: key, planVersionId, acceptanceAvailable: true })
    const accept = { proposalId, requestId: key, planVersionId, timezone: 'UTC' }
    expect((await invoke('accept_reviewed_week', { ...accept, planVersionId: randomUUID() })).isError).toBe(true)
    const accepted = await call('accept_reviewed_week', accept)
    expect(accepted.status).toBe('accepted')
    expect(await call('accept_reviewed_week', accept)).toEqual(accepted)
    const slots = accepted.sessions as Array<{sessionId: string; scheduledDate: string}>
    const { sessionId, scheduledDate } = slots[1]
    expect(scheduledDate).toBe('2026-12-15')
    vi.setSystemTime(scheduledDate + 'T19:02:00Z')
    const today = async () => {
      const r = await invoke('open_socius_today', { tzOffset: 0 })
      expect(r.isError, JSON.stringify(r.content).slice(0,120)).not.toBe(true)
      return (r._meta?.today as {schedule:{status:string}}).schedule.status
    }
    expect(await today()).toBe('planned')
    const session = await call(read, { sessionId })
    expect(session).toMatchObject({ scheduledDate, writable: true })
    const activities = session.activities as Array<{ id:string; work:{kind:string;sides:number} }>
    const activityId = activities.find(a => a.id === 'bench' && a.work.kind === 'repetitions' && a.work.sides === 1)?.id
    expect(activityId, JSON.stringify(activities.map(a=>[a.id,a.work.kind]))).toBeTruthy()
    const set = { sessionId, scheduledDate, tzOffset: 360, requestId: randomUUID(), report: {
      activityId, performedAt: scheduledDate + 'T19:00:10Z', side:'both', status:'performed', revision:1, setNumber:1, repetitions:6,
    } }
    expect((await invoke('record_scheduled_set', { ...set, scheduledDate:'2020-01-01' })).isError).toBe(true)
    for (const performedAt of ['2026-12-10T19:00:00Z', '2026-12-15T05:59:59Z', '2026-12-15T12:00:00']) {
      expect((await invoke('record_scheduled_set', { ...set, report: { ...set.report, performedAt } })).isError).toBe(true)
    }
    expect((await call(read, { sessionId })).latestReportIds).toEqual([])
    subject = foreign
    expect((await invoke('record_scheduled_set', set)).isError).toBe(true)
    subject = owner
    const saved = await call('record_scheduled_set', set)
    expect(await call('record_scheduled_set', set)).toEqual(saved)
    expect(await today()).toBe('planned')
    const { latestReportIds } = await call(read, { sessionId })
    expect(latestReportIds).toEqual([saved.reportId])
    const finish = { sessionId, scheduledDate, requestId: randomUUID(), latestReportIds, outcome:'modified',
      occurredAt:scheduledDate + 'T19:01:00Z', workoutDate:scheduledDate, tzOffset:360 }
    expect((await invoke('finish_scheduled_session', { ...finish, occurredAt:'2026-12-15T05:59:59Z' })).isError).toBe(true)
    expect((await invoke('finish_scheduled_session', { ...finish, latestReportIds: [] })).isError).toBe(true)
    const completed = await call('finish_scheduled_session', finish)
    expect(completed).toMatchObject({ status:'completed', receiptKey:'reviewed-completion:' + finish.requestId, replayed:false })
    expect(await call('finish_scheduled_session', finish)).toMatchObject({ workoutId:completed.workoutId, replayed:true })
    expect(await today()).toBe('completed')
    const month = { month:scheduledDate.slice(0,7), timezone:'UTC' }
    const response = await call('get_monthly_training_review', month)
    expect(response.review, JSON.stringify((response.review as { adherence: { gaps: string[] } }).adherence.gaps)).toMatchObject({ adherence: { totals:{completedLinked:1}, reviewedSets: {
      eligibleSessions:1, movements:expect.arrayContaining([expect.objectContaining({plannedSets:4, performedSets:1,
        recordedReps:6, setsWithinRepRange:1, unreportedSets:3})]) } },
      resistanceExposure:{coverage:{totalWorkouts:1}}, goalOutcomes:{status:'not_assessed',improvement:null} })
    await db.exec('SET CONSTRAINTS ALL IMMEDIATE')
    subject = foreign
    expect((await invoke('finish_scheduled_session', finish)).isError).toBe(true)
    expect((await call('get_monthly_training_review',month)).review).toMatchObject({adherence:{
      status:'no_accepted_plan',followThrough:{recordedCompletionRatio:null}}, resistanceExposure:{coverage:{totalWorkouts:0}}})
    expect(calls.filter(c=>c==='complete_reviewed_session')).toHaveLength(1)
  } finally {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    await client.close()
    await server.close()
    await db.exec('ROLLBACK; RESET ROLE')
    await db.close()
  }
}, 60000)
