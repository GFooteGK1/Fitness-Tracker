import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { buildMonthlyTrainingExposure, readMonthlyTrainingExposure } from '@/app/lib/coach/monthly-training-exposure'
import type { HistoryWorkoutRow } from '@/app/lib/coach/planning-history'

const owner = 'owner'
const reported = { origin: 'athlete_reported', reviewState: 'athlete_confirmed' }
const estimated = { origin: 'model_estimated', reviewState: 'athlete_confirmed' }
const row = (id: string, workout_date: string, blocks: unknown, fields: Record<string, unknown> = {}): HistoryWorkoutRow =>
  ({ id, user_id: owner, workout_date, blocks, created_at: '2026-11-30T13:00:00Z', rpe: 10,
    capture_revision: 2, capture_provenance: { schemaVersion: 1, occurrence: reported, fields: { blocks: reported, quantities: reported, ...fields } } })
const legacy = (name: string, sets: unknown, reps: unknown, title = 'Main work') => ({ block_type: 'STRENGTH', title,
  movements: [{ name, sets, reps }] })
const segmented = (name: string, performed: unknown, title = 'Strength') => ({ block_type: 'STRENGTH', title,
  segments: [{ rounds: 3, events: [{ movement_name: name, performed, prescribed: { sets: 10, reps: 10 } }] }] })
const source = (workouts: HistoryWorkoutRow[], changes: { complete?: boolean; available?: boolean; count?: number | null } = {}) =>
  ({ userId: owner, asOf: '2026-12-01T00:00:00Z', workouts, available: true, complete: true, count: workouts.length, ...changes })
const month = (workouts: HistoryWorkoutRow[], observed = '2026-11-30', today?: string) =>
  buildMonthlyTrainingExposure(source(workouts), '2026-11-01', '2026-11-30', observed, today)

describe('monthly training exposure', () => {
  it('distinguishes a confirmed scalar log from unreviewed imported set quantities on an active Sunday', () => {
    const imported = { origin: 'imported_unverified', reviewState: 'unreviewed' }
    const performed = { sets: [2, 2, 3, 3, 3].map(reps => ({ reps })) }
    const fixtures = [
      row('qwik', '2026-12-14', [segmented('Bench press', performed)], { quantities: imported }),
      row('scalar', '2026-12-18', [segmented('Bench press', { reps: 5 })]),
    ]
    const report = buildMonthlyTrainingExposure(source(fixtures), '2026-12-01', '2026-12-31', '2026-12-20', '2026-12-20')
    expect(report).toMatchObject({
      status: 'partial', counted: null,
      coverage: { totalWorkouts: 2, partialWeeks: [
        { observedStartsOn: '2026-12-01', observedEndsOn: '2026-12-06' },
        { observedStartsOn: '2026-12-14', observedEndsOn: '2026-12-20' },
      ], notCounted: [
        { date: '2026-12-14', status: 'logged, not counted yet', reason: expect.stringMatching(/imported.*review/i) },
        { date: '2026-12-18', status: 'logged, not counted yet', reason: expect.stringMatching(/set count.*working/i) },
      ] },
    })
    expect(report.muscles).toEqual([])
  })

  it.each(['blocks', 'blocks[0]', 'blocks[0].segments', 'blocks[0].segments[0]', 'blocks[0].segments[0].events',
    'blocks[0].segments[0].events[0]', 'quantities', 'blocks[0].segments[0].events[0].performed',
    'blocks[0].segments[0].events[0].performed.sets', 'blocks[0].segments[0].events[0].performed.sets[0]'])(
    'never promotes an unreviewed import at %s by confirming the encounter', key => {
      const replay = row('import', '2026-11-04', [segmented('Bench press',
        { sets: [{ sets: 4, reps: 5 }] }, 'Working sets')],
      { [key]: { origin: 'imported_unverified', reviewState: 'unreviewed' } })
      expect(month([replay])).toMatchObject({ status: 'partial', counted: null,
        coverage: { notCounted: [{ date: '2026-11-04', reason: expect.stringMatching(/imported.*review/i) }] } })
    })

  it.each(['blocks.blocks', 'blocks.blocks[0].movements'])('checks the legacy parent collection %s', key => {
    const replay = row('legacy', '2026-11-04', { blocks: [legacy('Bench press', 4, 5)] },
      { [key]: { origin: 'imported_unverified', reviewState: 'unreviewed' } })
    expect(month([replay])).toMatchObject({ status: 'partial', counted: null })
  })

  it('still counts the confirmed sibling of an imported set group', () => {
    const replay = row('mixed', '2026-11-04', [segmented('Bench press',
      { set_details: [{ sets: 4, reps: 5 }, { sets: 2, reps: 3 }] }, 'Working sets')], {
      'blocks[0].segments[0].events[0].performed.set_details[0]': { origin: 'imported_unverified', reviewState: 'unreviewed' },
    })
    expect(month([replay])).toMatchObject({ status: 'partial', counted: { physicalSets: 2, recordedRepetitions: 6 } })
  })

  it('counts a ladder once in a mixed week without treating ladder effort as set effort', () => {
    const report = month([row('ladder', '2026-11-04', [
      segmented('Bench', { sets: 1, reps: 8 }, 'Warm-up'),
      segmented('Bench', { sets: 5, set_details: [3, 4, 5, 6, 7].map(reps => ({ reps })), rpe: 8 }, 'Working sets'),
      segmented('Bench', { reps: 3 }),
    ])], '2026-11-08', '2026-11-08')
    expect(report.counted).toMatchObject({ physicalSets: 5, recordedRepetitions: 25, setsWithUnknownEffort: 5 })
    expect(report.coverage.notCounted).toHaveLength(1)
    const chest = report.muscles.find(m => m.muscle === 'chest')!
    expect(chest.weeks[1]).toMatchObject({ physicalSets: 5, recordedRepetitions: 25, fractionalSets: 5,
      setsWithUnknownEffort: 5, status: 'partial_week', referenceFractionalSets: null })
  })

  it('does not award working-set credit for unknown or estimated side counts', () => {
    for (const legs of [undefined, 2]) {
      const fields = legs ? { 'blocks[0].movements[0].legs': estimated } : {}
      const report = month([row('lunge', '2026-11-02', [{ block_type: 'STRENGTH', title: 'Main work',
        movements: [{ name: 'Walking lunge', sets: 4, reps_per_leg: 5, legs }] }], fields)])
      expect(report.status).toBe('partial')
      expect(report.coverage.exclusions.exact_repetitions_unknown).toBe(1)
      const quads = report.muscles.find(m => m.muscle === 'quadriceps')!
      expect(quads).toMatchObject({ physicalSets: 4, setsWithUnknownRepetitions: 4, fractionalSets: 0 })
      expect(quads.weeks[1].status).toBe('insufficient_evidence')
    }
  })

  it('keeps only detailed amounts and flags a conflicting aggregate set count', () => {
    const bench = (sets: number) => month([row('bench', '2026-11-02', [
      segmented('Bench press', { sets, reps: 5, set_details: [{ reps: 5, rir: 1 }] })])])
    const report = bench(4)
    expect(report.status).toBe('partial')
    expect(report.coverage.exclusions.set_count_mismatch).toBe(1)
    const chest = report.muscles.find(m => m.muscle === 'chest')!
    expect(chest).toMatchObject({ physicalSets: 1, recordedRepetitions: 5, fractionalSets: 0 })
    expect(chest.weeks[1].status).toBe('insufficient_evidence')
    expect(bench(1).status).toBe('available')
  })

  it('uses set detail once and reports direct and indirect sets by observed week', () => {
    const detail = Array.from({ length: 4 }, (_, index) => ({ id: `bench-${index}`, reps: 5 + index, rir: 2 }))
    const report = month([row('worked', '2026-11-02', [segmented('Bench press', { sets: 4, reps: 8, set_details: detail })])])
    const chest = report.muscles.find(value => value.muscle === 'chest')!
    const triceps = report.muscles.find(value => value.muscle === 'triceps')!
    expect(report.status).toBe('available')
    expect(chest).toMatchObject({ physicalSets: 4, recordedRepetitions: 26, fractionalSets: 4, weeksWithReferenceLogged: 1 })
    expect(chest.weeks[0]).toMatchObject({ observedDays: 1, status: 'partial_week', referenceFractionalSets: null })
    expect(chest.weeks[1]).toMatchObject({ startsOn: '2026-11-02', endsOn: '2026-11-08', status: 'reference_logged' })
    expect(triceps.weeks[1]).toMatchObject({ physicalSets: 4, fractionalSets: 2, status: 'below_reference_in_logs' })
    expect(chest.proratedMonthlyFractionalSets).toBe(120 / 7)
  })

  it('does not use preparation, conditioning, prescribed quantities, or segment rounds as actual work', () => {
    const report = month([row('partial', '2026-11-02', [legacy('Squat', 4, 8, 'Warm-up'),
      { ...legacy('Squat', 4, 8), block_type: 'EMOM' }, segmented('Squat', { reps: 5 }, 'Main work'),
      { block_type: 'STRENGTH', role: 'priority_adaptation', exercises: [{ movementId: 'barbell_back_squat', dose: { kind: 'sets_reps', sets: 4, repetitions: 5 } }] },
      legacy('Squat', 3, 5)])])
    expect(report.status).toBe('partial')
    expect(report.coverage.exclusions).toMatchObject({ preparation: 1, outside_resistance_scope: 1,
      explicit_set_count_missing: 1, prescription_without_recorded_actuals: 1 })
    const quads = report.muscles.find(value => value.muscle === 'quadriceps')!
    expect(quads).toMatchObject({ physicalSets: 3, recordedRepetitions: 15, fractionalSets: 3 })
    expect(quads.weeks[1].status).toBe('insufficient_evidence')
  })

  it('keeps unsupported estimates, duplicate sets and uncertain effort visible', () => {
    const first = 'blocks[0].segments[0].events[0].performed.set_details'
    const report = month([row('work', '2026-11-03', [segmented('Bench press', { set_details: [
      { id: 'repeat', reps: 2, rir: 3 }, { id: 'repeat', reps: 2, rir: 3 },
      { id: 'zero', reps: 0, rir: 3 }, { id: 'unknown', reps: null }, { id: 'no-effort', reps: 5, rir: 0 },
      { id: 'estimated-reps', reps: 8, rir: 1 }] }), legacy('Unknown Lift', 3, 10)], {
      [`${first}[4].rir`]: estimated, [`${first}[5].reps`]: estimated,
    })])
    expect(report.coverage.exclusions).toMatchObject({ duplicate_set_identity: 1, no_performed_repetitions: 1,
      exact_repetitions_unknown: 2, working_role_or_effort_unknown: 1, unmapped_resistance_movement: 1 })
    expect(report.muscles.find(value => value.muscle === 'chest')).toMatchObject({ physicalSets: 4,
      recordedRepetitions: 7, setsWithUnknownRepetitions: 2, fractionalSets: 1, setsWithUnknownEffort: 2 })
  })

  it('reports completed sides without doubling the fractional set dose', () => {
    const report = month([row('runner', '2026-11-04', [{ block_type: 'STRENGTH', role: 'priority_adaptation',
      movements: ['left', 'right'].map(side => ({ movementId: 'bodyweight_split_squat', completed: true, sets: 1,
        reps: 8, unilateralConvention: { side }, setReportId: `split-squat-${side}` })) }])])
    expect(report.muscles.find(value => value.muscle === 'quadriceps')).toMatchObject({ physicalSets: 2,
      recordedRepetitions: 16, fractionalSets: 1 })
    const glutes = report.muscles.find(value => value.muscle === 'glutes')!
    expect(glutes).toMatchObject({ fractionalSets: 0.5, proratedMonthlyFractionalSets: null, weeksWithReferenceLogged: null })
    expect(glutes.weeks[1]).toMatchObject({ status: 'reference_unavailable', referenceFractionalSets: null })
  })

  it('retains explicitly easy sets in recorded volume without crediting the weekly reference', () => {
    const report = month([row('effort', '2026-11-05', [{ block_type: 'STRENGTH', role: 'priority_adaptation',
      movements: [{ name: 'Bench Press', sets: 1, reps: 5, rir: 10 },
        { name: 'Bench Press', sets: 1, reps: 5, effort: { value: 3, scale: 'effort_0_10' } },
        { name: 'Bench Press', sets: 1, reps: 5, effort: { value: 7, scale: 'rir_based' } }] }])])
    expect(report.coverage.exclusions.low_recorded_set_effort).toBe(2)
    expect(report.muscles.find(value => value.muscle === 'chest')).toMatchObject({ physicalSets: 3,
      recordedRepetitions: 15, fractionalSets: 1, setsWithUnknownEffort: 0 })
  })

  it('includes an active Sunday but waits until Monday to score its week', () => {
    const workouts = [row('sunday', '2026-11-08', [legacy('Squat', 4, 8)])]
    const sunday = month(workouts, '2026-11-08', '2026-11-08')
    const monday = month(workouts, '2026-11-08', '2026-11-09')
    expect(sunday.observedDays).toBe(8)
    expect(sunday.muscles[0].weeks[1]).toMatchObject({ status: 'partial_week', fractionalSets: 4 })
    expect(monday.muscles[0].weeks[1]).toMatchObject({ status: 'reference_logged', fractionalSets: 4 })
  })

  it('separates empty, incomplete, and unavailable reads without making logging-completeness claims', () => {
    const empty = month([])
    const incomplete = buildMonthlyTrainingExposure(source([], { complete: false, count: 3 }), '2026-11-01', '2026-11-30', '2026-11-30')
    const unavailable = buildMonthlyTrainingExposure(source([], { available: false, count: null }), '2026-11-01', '2026-11-30', '2026-11-30')
    expect(empty).toMatchObject({ status: 'no_records', coverage: { loggingCoverage: 'unknown', retrievalComplete: true } })
    expect(empty.muscles[0]).toMatchObject({ physicalSets: 0, recordedRepetitions: 0, weeksWithReferenceLogged: 0 })
    expect(empty.muscles[0].weeks[1].status).toBe('no_qualifying_sets_logged')
    expect(incomplete).toMatchObject({ status: 'partial', muscles: [], coverage: { totalWorkouts: 3, retrievalComplete: false } })
    expect(unavailable).toMatchObject({ status: 'unavailable', muscles: [], coverage: { totalWorkouts: null, retrievalComplete: false } })
  })

  it('reads only owned current canonical rows through the observed date and rejects foreign rows', async () => {
    const methods = { select: vi.fn(), eq: vi.fn(), gte: vi.fn(), lte: vi.fn(), order: vi.fn(), limit: vi.fn() }
    for (const key of ['select', 'eq', 'gte', 'lte', 'order'] as const) methods[key].mockReturnValue(methods)
    const data = [row('first', '2026-11-02', [legacy('Squat', 4, 8)])]
    methods.limit.mockResolvedValueOnce({ data, count: 1, error: null })
      .mockResolvedValueOnce({ data: [{ ...data[0], user_id: 'someone-else' }], count: 1, error: null })
    const from = vi.fn().mockReturnValue(methods)
    const client = { from } as unknown as SupabaseClient
    const read = () => readMonthlyTrainingExposure(client, owner, '2026-11-01', '2026-11-30', '2026-11-08', '2026-11-08', '2026-12-01T00:00:00Z')
    expect((await read()).muscles[0].fractionalSets).toBe(4)
    expect(from).toHaveBeenCalledWith('workouts')
    expect(methods.eq).toHaveBeenCalledWith('user_id', owner)
    expect(methods.gte).toHaveBeenCalledWith('workout_date', '2026-11-01')
    expect(methods.lte).toHaveBeenCalledWith('workout_date', '2026-11-08')
    expect(methods.lte).toHaveBeenCalledWith('created_at', '2026-12-01T00:00:00Z')
    expect(await read()).toMatchObject({ status: 'unavailable', coverage: { returnedWorkouts: 0 } })
  })
})
