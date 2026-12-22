import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import { readMonthlyTrainingAdherence } from '@/app/lib/coach/monthly-training-adherence'
import { reviewedRollingWeek } from '../fixtures/reviewed-rolling-week'
import { reviewedSetReport } from '../fixtures/reviewed-set-report'

type Row = Record<string, unknown>
const owner = 'owner'
const makePlan = (id: string, acceptedAt: string, fields: Row = {}) => ({
  id, user_id: owner, program_id: 'program', status: 'accepted', accepted_at: acceptedAt,
  plan_mode: 'legacy_eight_week', window_start: null, window_end: null, ...fields,
})
const makeSlot = (id: string, date: string, fields: Row = {}) => ({
  id, user_id: owner, program_id: 'program', plan_version_id: 'plan', scheduled_date: date,
  session_index: 1, prescription: {}, status: 'planned', completed_workout_id: null, has_reports: false, ...fields,
  execution_plan_version_id: fields.execution_plan_version_id ?? fields.plan_version_id ?? 'plan',
})
const makeWorkout = (id: string, date: string) => ({
  id, user_id: owner, workout_date: date, execution_status: 'completed',
})

function fakeDb(tables: Record<string, Row[]>, state: { fail?: string; foreign?: string } = {}) {
  return {
    from(table: string) {
      const filters: Array<(row: Row) => boolean> = []
      const query = {
        select: () => query,
        order: () => query,
        eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query },
        in: (key: string, values: unknown[]) => { filters.push(row => values.includes(row[key])); return query },
        lt: (key: string, value: string) => {
          filters.push(row => typeof row[key] === 'string' && Date.parse(row[key]) < Date.parse(value))
          return query
        },
        lte: (key: string, value: string) => {
          filters.push(row => typeof row[key] === 'string' && Date.parse(row[key]) <= Date.parse(value))
          return query
        },
        limit: async (limit: number) => {
          const rows = (tables[table] ?? []).filter(row => filters.every(filter => filter(row)))
          const data = rows.slice(0, limit).map(row => state.foreign === table ? { ...row, user_id: 'foreign' } : row)
          return { data, count: rows.length, error: table === state.fail ? { message: 'Unavailable' } : null }
        },
      }
      return query
    },
  } as unknown as SupabaseClient
}

describe('monthly training adherence', () => {
  it('matches only the latest report for each prescribed set and isolates unavailable comparisons', async () => {
    const { plan, intent } = reviewedRollingWeek('2026-10-05')
    const slots = plan.scheduledSessions.map((slot, index) => makeSlot('slot' + index, slot.scheduledDate,
      { session_index: index + 1, prescription: slot.prescription }))
    const index = plan.scheduledSessions.findIndex(slot => slot.prescription.content.steps.some(step => step.id === 'squat'))
    Object.assign(slots[index], { status: 'completed', completed_workout_id: 'w', completion_contract_version: 3, has_reports: true })
    const date = plan.scheduledSessions[index].scheduledDate
    function row(setNumber: number, revision: number, repetitions: number | null) {
      const performedAt = date + 'T17:00:00Z'
      return { user_id: owner, id: 'set-' + setNumber + '-' + revision, plan_version_id: 'plan',
        prescribed_session_id: 'slot' + index, side: 'both', set_number: setNumber, revision, activity_id: 'squat',
        created_at: performedAt, report: { ...reviewedSetReport('squat'), performedAt, revision, setNumber, repetitions } }
    }
    const tables = {
      training_plan_versions: [makePlan('plan', '2026-10-04T17:00:00Z', { plan_mode: 'rolling_weekly',
        window_start: plan.windowStart, window_end: plan.windowEnd, intent })],
      coach_effective_prescribed_sessions: slots, workouts: [makeWorkout('w', date)],
      coach_reviewed_set_reports: [row(1, 1, 3), row(2, 1, null), row(4, 1, 3), row(1, 2, 2)],
    }
    const read = (state = {}) => readMonthlyTrainingAdherence(fakeDb(tables, state), owner, '2026-10-01','2026-10-31','2026-10-31')
    expect((await read()).reviewedSets).toMatchObject({ status: 'partial', movements: expect.arrayContaining([
      expect.objectContaining({ movementId: 'barbell_back_squat', plannedSets: 3, performedSets: 2, recordedReps: 2,
        setsWithinRepRange: 0, unreportedSets: 1, unknownReps: 1 }),
    ]) })
    for (const state of [{ fail: 'coach_reviewed_set_reports' }, { foreign: 'coach_reviewed_set_reports' }]) {
      expect(await read(state)).toMatchObject({ totals: { completedLinked: 1 }, reviewedSets: { status: 'unavailable', movements: null } })
    }
    tables.coach_reviewed_set_reports.shift()
    expect((await read()).reviewedSets).toMatchObject({ status: 'unavailable', movements: null })
  })

  it('counts only accepted and dated sessions, with explicit evidence states and local month boundaries', async () => {
    const database = fakeDb({
      training_plan_versions: [
        makePlan('plan', '2026-10-01T04:30:00.000Z'),
        makePlan('proposed', '2026-10-01T05:00:00.000Z', { status: 'proposed' }),
      ],
      coach_effective_prescribed_sessions: [
        makeSlot('september', '2026-09-30'),
        makeSlot('logged', '2026-10-01', { status: 'completed', completed_workout_id: 'workout' }),
        makeSlot('unlinked', '2026-10-05'),
        makeSlot('out-of-month', '2026-10-06', { status: 'completed', completed_workout_id: 'november' }),
        makeSlot('skipped', '2026-10-13', { status: 'skipped' }),
        makeSlot('seen', '2026-10-14', { has_reports: true }),
        makeSlot('today', '2026-10-15'),
        makeSlot('upcoming', '2026-10-16'),
        makeSlot('november', '2026-11-01'),
        makeSlot('never-accepted', '2026-10-10', { plan_version_id: 'proposed' }),
      ],
      workouts: [
        makeWorkout('workout', '2026-10-02'),
        makeWorkout('standalone', '2026-10-05'),
        makeWorkout('november', '2026-11-01'),
      ],
    })
    const result = await readMonthlyTrainingAdherence(database, owner, '2026-10-01', '2026-10-31',
      '2026-10-15', 'America/Chicago', '2026-10-15')
    expect(result.status).toBe('available')
    expect(result.totals).toEqual({
      acceptedPlanDays: 6, chatSessionsThroughDate: 0, observedDaysWithoutVerifiedSchedule: 9,
      scheduledThroughDate: 6, savedLegacySessionsThroughDate: 6, upcoming: 1, completedLinked: 1,
      completedLate: 1, completedOutsideMonth: 0,
      completedAfterObservationDate: 1, completedCarriedForward: 0, skipped: 1, noLinkedRecord: 1,
      unfinalizedEvidence: 1, openToday: 1, unverifiedCompletion: 0,
    })
    expect(result.followThrough).toEqual({ linkedCompletions: 1, sessionsDueForReview: 5, recordedCompletionRatio: 0.2 })
    expect(result.weeks[0]).toMatchObject({ startsOn: '2026-10-01', endsOn: '2026-10-04', completedLinked: 1 })
    expect(result.weeks.at(-1)).toMatchObject({ startsOn: '2026-10-26', endsOn: '2026-10-31' })
    const closed = await readMonthlyTrainingAdherence(database, owner, '2026-10-01', '2026-10-31',
      '2026-10-31', 'America/Chicago', '2026-11-02')
    expect(closed.totals).toMatchObject({ completedOutsideMonth: 1, completedAfterObservationDate: 0, completedLinked: 1 })
  })

  it('uses historical weekly plans and carried execution once across a same-week replacement', async () => {
    const priorWeek = reviewedRollingWeek('2026-10-05')
    const laterWeek = reviewedRollingWeek('2026-10-12')
    const weeklyPlan = (id: string, acceptedAt: string, week: ReturnType<typeof reviewedRollingWeek>, status: string) =>
      makePlan(id, acceptedAt, { status, plan_mode: 'rolling_weekly', window_start: week.plan.windowStart,
        window_end: week.plan.windowEnd, intent: week.intent })
    const weeklySlots = (id: string, week: ReturnType<typeof reviewedRollingWeek>,
      prefix: string, executionPlanId: string, hasWorkouts = false) =>
      week.plan.scheduledSessions.map((slot, index) => makeSlot(prefix + index, slot.scheduledDate, {
        plan_version_id: id, execution_plan_version_id: executionPlanId, session_index: index + 1, prescription: slot.prescription,
        ...(hasWorkouts && (index === 0 || index === 3) ? { status: 'completed', completed_workout_id: 'performed' + index } : {}),
      }))
    const database = fakeDb({
      training_plan_versions: [
        weeklyPlan('original', '2026-10-04T17:00:00Z', priorWeek, 'superseded'),
        weeklyPlan('replacement', '2026-10-07T17:00:00Z', priorWeek, 'superseded'),
        weeklyPlan('next', '2026-10-08T17:00:00Z', laterWeek, 'accepted'),
      ],
      coach_effective_prescribed_sessions: [
        ...weeklySlots('original', priorWeek, 'prior', 'original', true),
        ...weeklySlots('replacement', priorWeek, 'prior', 'original', true),
        ...weeklySlots('next', laterWeek, 'later', 'next'),
      ],
      workouts: [
        makeWorkout('performed0', priorWeek.plan.scheduledSessions[0].scheduledDate),
        makeWorkout('performed3', priorWeek.plan.scheduledSessions[3].scheduledDate),
      ],
    })
    const result = await readMonthlyTrainingAdherence(database, owner, '2026-10-01', '2026-10-31', '2026-10-31')
    expect(result.status).toBe('available')
    expect(result.totals).toMatchObject({
      acceptedPlanDays: 14, scheduledThroughDate: priorWeek.plan.scheduledSessions.length + laterWeek.plan.scheduledSessions.length,
      completedLinked: 2, completedCarriedForward: 1,
    })
  })

  it('ignores plans accepted later than the current review read time', async () => {
    const database = fakeDb({
      training_plan_versions: [
        makePlan('plan', '2026-10-15T20:00:00Z'),
      ],
      coach_effective_prescribed_sessions: [makeSlot('later', '2026-10-15')],
    })
    const result = await readMonthlyTrainingAdherence(database, owner, '2026-10-01', '2026-10-31',
      '2026-10-15', 'America/Chicago', '2026-10-15', '2026-10-15T18:00:00Z')
    expect(result).toMatchObject({ status: 'no_accepted_plan', totals: { scheduledThroughDate: 0 },
      gaps: [] })
  })

  it('keeps execution states unverified when a slot or linked workout changes after the review read time', async () => {
    const afterRead = '2026-10-15T18:00:01Z'
    const database = fakeDb({
      training_plan_versions: [makePlan('plan', '2026-10-01T00:00:00Z')],
      coach_effective_prescribed_sessions: [
        makeSlot('status-changed', '2026-10-10', { status: 'skipped', updated_at: afterRead }),
        makeSlot('workout-changed', '2026-10-12', { status: 'completed', completed_workout_id: 'changed' }),
        makeSlot('workout-created', '2026-10-13', { status: 'completed', completed_workout_id: 'new' }),
        makeSlot('stable', '2026-10-14', { status: 'completed', completed_workout_id: 'saved' }),
      ],
      workouts: [
        { ...makeWorkout('changed', '2026-10-12'), updated_at: afterRead },
        { ...makeWorkout('new', '2026-10-13'), created_at: afterRead },
        { ...makeWorkout('saved', '2026-10-14'), updated_at: '2026-10-15T17:00:00Z' },
      ],
    })
    const result = await readMonthlyTrainingAdherence(database, owner, '2026-10-01', '2026-10-31',
      '2026-10-15', 'America/Chicago', '2026-10-15', '2026-10-15T18:00:00Z')
    expect(result).toMatchObject({ status: 'partial', totals: {
      scheduledThroughDate: 4, completedLinked: 1, skipped: 0, unverifiedCompletion: 3,
    }, gaps: ['session_changed_during_review', 'linked_completion_unverified'],
    followThrough: { linkedCompletions: 1, sessionsDueForReview: 4, recordedCompletionRatio: null } })
  })

  it('leaves a missing link unverified and excludes an overlapping accepted program', async () => {
    const database = fakeDb({
      training_plan_versions: [
        makePlan('plan', '2026-10-01T00:00:00Z'),
        makePlan('other', '2026-10-01T00:00:00Z', { program_id: 'other-program' }),
      ],
      coach_effective_prescribed_sessions: [
        makeSlot('missing', '2026-10-03', { status: 'completed', completed_workout_id: 'missing-workout' }),
        makeSlot('overlap-a', '2026-10-04'),
        makeSlot('overlap-b', '2026-10-04', { program_id: 'other-program', plan_version_id: 'other' }),
      ],
    })
    const result = await readMonthlyTrainingAdherence(database, owner, '2026-10-01', '2026-10-31', '2026-10-31')
    expect(result).toMatchObject({ status: 'partial', totals: { scheduledThroughDate: 1, unverifiedCompletion: 1, completedLinked: 0 },
      followThrough: { linkedCompletions: 0, sessionsDueForReview: 1, recordedCompletionRatio: null },
      gaps: ['overlapping_accepted_programs', 'linked_completion_unverified'] })
  })

  it('fails an incomplete mapped manifest closed and rejects cross-owner source rows', async () => {
    const week = reviewedRollingWeek('2026-10-05')
    const tables = {
      training_plan_versions: [
        makePlan('plan', '2026-10-04T17:00:00Z', { plan_mode: 'rolling_weekly',
          window_start: week.plan.windowStart, window_end: week.plan.windowEnd, intent: week.intent }),
      ],
      coach_effective_prescribed_sessions: [],
    }
    const partial = await readMonthlyTrainingAdherence(fakeDb(tables), owner, '2026-10-01', '2026-10-31', '2026-10-31')
    expect(partial).toMatchObject({ status: 'partial', totals: null, followThrough: null, weeks: [],
      gaps: ['accepted_schedule_incomplete'] })
    const foreign = await readMonthlyTrainingAdherence(fakeDb(tables, { foreign: 'training_plan_versions' }), owner,
      '2026-10-01', '2026-10-31', '2026-10-31')
    expect(foreign).toMatchObject({ status: 'unavailable', totals: null, gaps: ['accepted_plan_history_unavailable'] })
  })
})
