import { randomUUID } from 'node:crypto'
import { renderToStaticMarkup } from 'react-dom/server'
import { AuthSessionMissingError } from '@supabase/supabase-js'
import { createServerClient } from '@/app/lib/auth/supabase-server'
import MonthlyReviewPage from '@/app/qualification/monthly-review/page'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createCoachingContextMcpServer } from '@/app/lib/coach/coaching-context-mcp'
import { readMonthlyTrainingAdherence } from '@/app/lib/coach/monthly-training-adherence'
import { reviewedSessionActivities } from '@/app/lib/coach/reviewed-session-contract'
import { reviewedCompletion } from '../fixtures/reviewed-completion'
import { reviewedSetReport } from '../fixtures/reviewed-set-report'
import { lifecycleIds, sourceClient, supervisedLifecycleFixture } from './supervised-lifecycle-fixture'

let fixture: Awaited<ReturnType<typeof supervisedLifecycleFixture>>
vi.mock('@/app/lib/auth/supabase-server', () => ({ createServerClient: vi.fn() }))

beforeAll(async () => {
  fixture = await supervisedLifecycleFixture(false, true, false, '2026-10-05', '2026-10-04T21:00:00Z')
}, 30_000)
afterAll(async () => { await fixture?.db.close() })

it('reports carried sessions and actual resistance work through MCP and isolates another owner', async () => {
  const { db, actor, scalar, original } = fixture
  const { owner, foreign, program, base } = lifecycleIds
  const replacement = randomUUID()
  await db.exec('BEGIN')
  try {
    // Seed a historical revision using the actual mapped-slot guard. Keep the
    // canonical execution identities even though the planning version changes.
    await db.query(`INSERT INTO training_plan_versions(id,program_id,user_id,version,status,reference_version,policy_version,
      plan_mode,window_start,window_end,sequence_number,intent,input_snapshot)
      SELECT $1,program_id,user_id,2,'proposed',reference_version,policy_version,plan_mode,window_start,window_end,
        sequence_number,intent,'{"reviewedExecutionStorage":"reviewed_execution_slots_v1"}'::jsonb
      FROM training_plan_versions WHERE id=$2`, [replacement, base])
    await db.query(`INSERT INTO coach_reviewed_execution_slots(plan_version_id,program_id,user_id,session_index,prescribed_session_id,execution_plan_version_id)
      SELECT $1,program_id,user_id,session_index,id,plan_version_id FROM prescribed_sessions WHERE plan_version_id=$2`,
    [replacement, base])
    await db.query("UPDATE training_plan_versions SET status='superseded' WHERE id=$1", [base])
    await db.query("UPDATE training_plan_versions SET status='accepted',accepted_at='2026-10-05T12:00:00Z' WHERE id=$1",
      [replacement])
    await db.query('UPDATE training_programs SET active_plan_version_id=$1 WHERE id=$2', [replacement, program])

    const target = original.plan.scheduledSessions.find(slot =>
      reviewedSessionActivities(slot.prescription.content).some(activity => activity.id === 'squat'))
    if (!target) throw new Error('Synthetic plan needs a squat session')
    const standalone = original.plan.scheduledSessions.find(slot => slot.scheduledDate !== target.scheduledDate)
    if (!standalone) throw new Error('Synthetic plan needs another session')
    const targetId = await scalar<string>(`SELECT id AS value FROM prescribed_sessions WHERE plan_version_id=$1 AND scheduled_date=$2`,
      [base, target.scheduledDate])
    await actor()
    const setReport = { ...reviewedSetReport('squat'), repetitions: 3, performedAt: target.scheduledDate + 'T17:00:00Z' }
    const reportId = await scalar<string>('SELECT id AS value FROM record_reviewed_session_set($1,$2,$3)',
      [targetId, randomUUID(), JSON.stringify(setReport)])
    const completion = { ...reviewedCompletion([reportId]), occurredAt: target.scheduledDate + 'T18:00:00Z',
      workoutDate: target.scheduledDate }
    await scalar('SELECT complete_reviewed_session($1,$2,$3) AS value', [targetId, randomUUID(), JSON.stringify(completion)])
    const standaloneBlocks = [{ block_type: 'STRENGTH', title: 'Main work',
      movements: [{ name: 'Bench press', sets: 4, reps: 5 }, { name: 'Walking lunge', sets: 4, reps_per_leg: 5 }] }]
    await db.query("INSERT INTO workouts(user_id,workout_date,input_text,blocks) VALUES ($1,$2,'Standalone fixture',$3)",
      [owner, standalone.scheduledDate, JSON.stringify(standaloneBlocks)])

    const from = '2026-10-01', to = '2026-10-31'
    const report = await readMonthlyTrainingAdherence(sourceClient(db, owner), owner, from, to, to, 'America/Chicago')
    expect(report).toMatchObject({ status: 'available', totals: {
      acceptedPlanDays: 7, scheduledThroughDate: original.plan.scheduledSessions.length, completedLinked: 1,
      completedCarriedForward: 1, noLinkedRecord: original.plan.scheduledSessions.length - 1,
    } })
    // Attempt to read the first owner's records using the second role's RLS
    // identity, even though the query itself names the first owner.
    const foreignRead = await readMonthlyTrainingAdherence(sourceClient(db, foreign), owner, from, to, to, 'America/Chicago')
    expect(foreignRead).toMatchObject({ status: 'no_accepted_plan', totals: { scheduledThroughDate: 0, completedLinked: 0 } })

    // Set the report clock after the migration's real SQL capture timestamp.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime('2099-11-01T12:00:00Z')
    const policy = { clientId: 'test-client', issuer: 'https://test.invalid', resource: 'https://test.invalid/api/mcp' }
    const calls: string[] = []
    const server = createCoachingContextMcpServer(async () => ({
      db: sourceClient(db, owner, 'authenticated', calls),
      principal: { ...policy, subject: owner, role: 'authenticated', expiresAt: Date.now() + 60_000 },
    }), policy, { writesEnabled: false })
    const client = new Client({ name: 'monthly-review-db-fixture', version: '1.0.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    try {
      await server.connect(serverTransport)
      await client.connect(clientTransport)
      const response = await client.callTool({
        name: 'get_monthly_training_review', arguments: { month: '2026-10', timezone: 'America/Chicago' },
      })
      expect(response.isError).toBe(false)
      expect(response.structuredContent).toMatchObject({ review: {
        adherence: { totals: { completedLinked: 1, completedCarriedForward: 1 },
          reviewedSets: { status: 'partial', linkedSessions: 1, eligibleSessions: 1,
            movements: expect.arrayContaining([
              expect.objectContaining({ movementId: 'barbell_back_squat', plannedSets: 3,
                performedSets: 1, recordedReps: 3, setsWithinRepRange: 1, unreportedSets: 2 }),
              expect.objectContaining({ movementId: 'bodyweight_calf_raise',
                plannedSets: 2, performedSets: 0, unreportedSets: 2 }),
            ]) } },
        goalOutcomes: { status: 'not_assessed', improvement: null, reason: 'no_linked_baseline' },
        resistanceExposure: {
          coverage: { totalWorkouts: 2, returnedWorkouts: 2, retrievalComplete: true },
          muscles: expect.arrayContaining([
            expect.objectContaining({ muscle: 'quadriceps', physicalSets: 5, recordedRepetitions: 3, setsWithUnknownRepetitions: 4 }),
            expect.objectContaining({ muscle: 'chest', physicalSets: 4, recordedRepetitions: 20, weeksWithReferenceLogged: 1 }),
          ]),
        },
      } })
      expect(calls).toEqual([])
      expect(JSON.stringify(response)).not.toContain(reportId)
      expect(JSON.stringify(response)).not.toContain(owner)

      vi.stubEnv('VERCEL_PROJECT_ID', 'prj_5jRJfMjTjvzKYdZnYZA3dxtnbe5f')
      vi.stubEnv('VERCEL_ENV', 'preview')
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://rwcbrkirzwjrfrvmfvxk.supabase.co')
      const render = async (month = '2026-10') => renderToStaticMarkup(await MonthlyReviewPage({
        searchParams: Promise.resolve({ month }),
      }))
      const clientFor = (id: string) => sourceClient(db, id) as Awaited<ReturnType<typeof createServerClient>>
      vi.mocked(createServerClient).mockResolvedValue(clientFor(owner))
      const html = await render()
      expect(html).toContain('3 recorded, 4 sets unknown')
      for (const phrase of ['barbell back squat', 'Planned 3 sets of 3 reps', '2 unreported',
        'Goal progress unavailable', 'No measured baseline is linked']) expect(html).toContain(phrase)
      expect(await render('2026-09')).toContain('No accepted schedule')
      vi.mocked(createServerClient).mockResolvedValue(clientFor(foreign))
      const other = await render()
      expect(other).toContain('No accepted schedule')
      expect(other).toContain('No workouts logged')
      expect(other).toContain('The schedule cannot establish a goal measurement')
      expect(other).not.toContain('barbell back squat')
      const signedOut = clientFor(owner)
      vi.spyOn(signedOut.auth, 'getUser').mockResolvedValue({ data: { user: null }, error: new AuthSessionMissingError() })
      vi.mocked(createServerClient).mockResolvedValue(signedOut)
      expect(await render()).toContain('Sign in to staging')
    } finally {
      vi.unstubAllEnvs()
      vi.restoreAllMocks()
      await client.close()
      await server.close()
      vi.useRealTimers()
    }
  } finally {
    await db.exec('ROLLBACK; RESET ROLE')
  }
}, 30_000)
