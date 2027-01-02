import type { SupabaseClient } from '@supabase/supabase-js'
import { expect, it, vi } from 'vitest'
import { parseMonthlyTrainingReviewWindow, readMonthlyTrainingReview } from '../../app/lib/coach/monthly-training-review-tool'
import { intent, runningOutcome } from '../fixtures/personalized-coaching/intent'

vi.mock('../../app/lib/coach/monthly-training-exposure', () => ({
  readMonthlyTrainingExposure: async () => ({ status: 'available', totals: { countedSets: 42 } }),
}))
vi.mock('../../app/lib/coach/daily-programming-review', () => ({
  readDailyProgramming: async () => ({ status: 'available', days: [] }),
}))
// Keep the actual adherence reader and its manifest-to-slot verification.
// The fixture supplies the already decoded weekly plan at the parser boundary.
vi.mock('../../app/lib/coach/rolling-weekly-api', async () => {
  const original = await vi.importActual<typeof import('../../app/lib/coach/rolling-weekly-api')>('../../app/lib/coach/rolling-weekly-api')
  return { ...original, decodeCoachWeeklyIntent: (plan: unknown) => ({ kind: 'standard', plan }) }
})

type Row = Record<string, unknown>
const owner = '10000000-0000-4000-8000-000000000001'
const baselineId = '20000000-0000-4000-8000-000000000001'
const followId = '20000000-0000-4000-8000-000000000002'
const readAt = '2026-11-07T04:00:00.000Z'
const window = parseMonthlyTrainingReviewWindow({ month: '2026-11', timezone: 'America/Chicago' }, readAt)

function database(tables: Record<string, Row[]>) {
  return {
    from(table: string) {
      let rows = [...(tables[table] ?? [])]
      return {
        select() { return this },
        eq(field: string, value: unknown) { rows = rows.filter(row => row[field] === value); return this },
        in(field: string, values: unknown[]) { rows = rows.filter(row => values.includes(row[field])); return this },
        lt(field: string, value: string) { rows = rows.filter(row => String(row[field]) < value); return this },
        lte(field: string, value: string) { rows = rows.filter(row => String(row[field]) <= value); return this },
        gte(field: string, value: string) { rows = rows.filter(row => String(row[field]) >= value); return this },
        order() { return this },
        limit(size: number) { return Promise.resolve({ data: rows.slice(0, size), count: rows.length, error: null }) },
      }
    },
  } as unknown as SupabaseClient
}

function fixture() {
  const outcome = runningOutcome()
  outcome.baseline = { status: 'referenced', observationId: baselineId }
  outcome.binding.assessmentContext = { repetitions: null, externalLoad: null, duration: null,
    techniqueModifiers: ['chip_timing'], environmentModifiers: [] }
  const measurement = outcome.measurement!
  const modifiers = { movementId: null, variationId: null, distance: outcome.binding.distance,
    equipmentIds: outcome.binding.equipmentIds, repetitions: null, externalLoad: null, duration: null,
    techniqueModifiers: ['chip_timing'], environmentModifiers: [] }
  const metadata = { goalId: outcome.goal.id, origin: 'athlete_reported',
    assessmentDefinitionVersion: measurement.assessmentDefinition.version, protocolId: measurement.protocol.id }
  const group = (id: string, observedAt: string): Row => ({
    id, user_id: owner, status: 'complete', verification_status: 'athlete_confirmed', verified_by: owner,
    source_kind: 'manual', source_system: 'sociusfit_training_baseline', observed_at: observedAt,
    assessment_definition_id: measurement.assessmentDefinition.id, protocol_version: measurement.protocol.version,
    comparison_modifiers: structuredClone(modifiers), metadata: { ...metadata },
  })
  const value = (id: string, groupId: string, result: number): Row => ({
    id, user_id: owner, group_id: groupId, status: 'complete', semantic_role: 'direct_outcome',
    metric_id: measurement.metricId, unit: measurement.unit, value_numeric: result,
  })
  const baseline = group(baselineId, '2026-11-01T02:30:00.000Z')
  const followUp = group(followId, '2026-11-07T03:00:00.000Z')
  const baselineValue = value('value-base', baselineId, 1200)
  const followValue = value('value-follow', followId, 1170)
  const prescription = { format: 'fixture', activity: 'run' }
  const plan = {
    id: 'week', user_id: owner, program_id: 'program', status: 'accepted', plan_mode: 'rolling_weekly',
    accepted_at: '2026-11-02T12:00:00.000Z', window_start: '2026-11-02', window_end: '2026-11-08',
    intent: { windowStart: '2026-11-02', windowEnd: '2026-11-08',
      directionSnapshot: { trainingIntent: { schemaVersion: 1, memoryId: 'memory', memoryVersion: 1, content: intent(outcome) } },
      scheduledSessions: [{ scheduledDate: '2026-11-03', prescription }] },
  }
  const slot: Row = { id: 'slot', user_id: owner, program_id: 'program', plan_version_id: 'week',
    execution_plan_version_id: 'week', scheduled_date: '2026-11-03', session_index: 1,
    status: 'planned', completed_workout_id: null, has_reports: false, prescription }
  const groups = [baseline, followUp]
  const values = [baselineValue, followValue]
  const tables = { training_plan_versions: [plan], coach_effective_prescribed_sessions: [slot],
    chat_training_weeks: [], performance_observation_groups: groups, performance_observation_values: values }
  return { tables, plan, slot, outcome, baseline, followUp, baselineValue, followValue, groups, values, metadata, modifiers }
}

it('compares only eligible monthly goal results', async () => {
  const review = (data: ReturnType<typeof fixture>) => readMonthlyTrainingReview(database(data.tables), owner, window, readAt)
  const data = fixture()
  const faster = await review(data)
  expect(faster.goalOutcomes).toEqual({
    status: 'assessed', improvement: true, goalId: 'goal:5k', metric: 'run.time', unit: 's',
    protocol: 'run-time-trial-standard', method: 'chip_timing',
    baseline: { observationId: baselineId, date: '2026-10-31', value: 1200 },
    followUp: { observationId: followId, date: '2026-11-06', value: 1170 }, delta: -30,
  })
  expect(faster.adherence).toMatchObject({ status: 'available', baselineLink: 'referenced', totals: { scheduledThroughDate: 1 } })
  expect(faster.resistanceExposure).toEqual({ status: 'available', totals: { countedSets: 42 } })
  expect(faster.dailyProgramming).toEqual({ status: 'available', days: [] })
  for (const result of [1200, 1230]) {
    data.followValue.value_numeric = result
    const changed = await review(data)
    expect(changed.goalOutcomes).toMatchObject({ status: 'assessed', improvement: false, delta: result - 1200 })
    expect({ ...changed, goalOutcomes: null }).toEqual({ ...faster, goalOutcomes: null })
  }

  const invalid: Array<(rows: ReturnType<typeof fixture>) => void> = [
    rows => { rows.baseline.user_id = 'other' },
    rows => { rows.followUp.user_id = 'other' },
    rows => { rows.baselineValue.user_id = 'other' },
    rows => { rows.followValue.user_id = 'other' },
    rows => { rows.followUp.verified_by = 'other' },
    rows => { rows.baseline.verification_status = 'pending' },
    rows => { rows.followUp.status = 'incomplete' },
    rows => { rows.baseline.metadata = { ...rows.metadata, goalId: 'different-goal' } },
    rows => { rows.followUp.metadata = { ...rows.metadata, goalId: 'different-goal' } },
    rows => { rows.followUp.metadata = { ...rows.metadata, protocolId: 'different-protocol' } },
    rows => { rows.followUp.metadata = { ...rows.metadata, assessmentDefinitionVersion: '2.0.0' } },
    rows => { rows.followUp.assessment_definition_id = 'sprint.time' },
    rows => { rows.followUp.protocol_version = '2.0.0' },
    rows => { rows.followUp.comparison_modifiers = { ...rows.modifiers, techniqueModifiers: ['hand_timing'] } },
    rows => { rows.followUp.comparison_modifiers = { ...rows.modifiers, distance: { value: 1000, unit: 'm' } } },
    rows => {
      rows.outcome.binding.assessmentContext!.techniqueModifiers = ['unknown']
      for (const group of rows.groups) group.comparison_modifiers = { ...rows.modifiers, techniqueModifiers: ['unknown'] }
    },
    rows => { rows.followValue.unit = 'min' },
    rows => { rows.followValue.metric_id = 'sprint.time' },
    rows => { rows.followValue.semantic_role = 'estimate' },
    rows => { rows.followValue.status = 'excluded' },
    rows => { rows.followValue.value_numeric = null },
    rows => { rows.followValue.value_numeric = Number.NaN },
    rows => { rows.values.pop() },
    rows => { rows.groups.shift() },
    rows => { rows.followUp.observed_at = '2026-11-01T03:00:00.000Z' },
    rows => { rows.baseline.observed_at = '2026-11-06T15:00:00.000Z' },
    rows => { rows.baseline.observed_at = '2026-11-06T21:00:00.000Z'; rows.followUp.observed_at = '2026-11-05T20:00:00.000Z' },
    rows => { rows.followUp.observed_at = '2026-11-07T05:00:00.000Z' },
    rows => { rows.followUp.observed_at = '2026-11-08T12:00:00.000Z' },
    rows => { rows.values.push({ ...rows.followValue, id: 'duplicate-value' }) },
    rows => {
      rows.groups.push({ ...rows.followUp, id: 'another-result', observed_at: '2026-11-05T18:00:00.000Z' })
      rows.values.push({ ...rows.followValue, id: 'another-value', group_id: 'another-result' })
    },
    rows => { rows.outcome.goal.status = 'paused' },
    rows => { rows.outcome.baseline = { status: 'unknown' } },
    rows => { rows.slot.prescription = { activity: 'different' } },
    rows => { rows.plan.status = 'draft' },
  ]
  for (const invalidate of invalid) {
    const rows = fixture()
    invalidate(rows)
    const result = await review(rows)
    expect(result.goalOutcomes, invalidate.toString()).toEqual({
      status: 'not_assessed', improvement: null, reason: expect.stringMatching(/^[a-z]+(?:_[a-z]+)*$/),
    })
    expect(result.resistanceExposure).toEqual(faster.resistanceExposure)
    expect(result.interpretations).toEqual(faster.interpretations)
  }
  const empty = await readMonthlyTrainingReview(database({}), owner, window, readAt)
  expect(empty.goalOutcomes).toEqual({ status: 'not_assessed', improvement: null, reason: 'goal_binding_unavailable' })
})
