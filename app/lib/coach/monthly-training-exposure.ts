import type { SupabaseClient } from '@supabase/supabase-js'
import { formatUTCAsLocalDateWithOffset } from '../timezone-utils'
import { getMovementsByAssessmentAlias, MOVEMENT_CATALOG, MOVEMENT_CATALOG_VERSION } from './movement-catalog'
import { historyFieldProvenance, resolveHistorySnapshot, type HistoryWorkoutRow } from './planning-history'

const DAY_MS = 86_400_000
const WORKOUT_LIMIT = 100
const WORKOUT_CHARACTER_LIMIT = 2_000_000
const WORKOUT_TOTAL_CHARACTER_LIMIT = 12_000_000
const WEEKLY_REFERENCE = 4
const REFERENCE_MUSCLES = ['quadriceps', 'hamstrings', 'chest', 'anterior_deltoids', 'trapezius', 'triceps', 'biceps'] as const
type Muscle = typeof REFERENCE_MUSCLES[number] | 'glutes' | 'calves' | 'lats' | 'upper_back' | 'core'
type MuscleWeights = Partial<Record<Muscle, 1 | 0.5>>

// Explicit attribution for the resistance movements supported by this report.
// General catalog regions express programming coverage, not direct/indirect volume.
const kneeDominant = { quadriceps: 1, glutes: 1 } as const
const lunge = { quadriceps: 1, glutes: 0.5 } as const
const hinge = { hamstrings: 1, glutes: 1 } as const
const press = { chest: 1, anterior_deltoids: 0.5, triceps: 0.5 } as const
const overhead = { anterior_deltoids: 1, triceps: 0.5 } as const
const row = { upper_back: 1, trapezius: 0.5, lats: 0.5, biceps: 0.5 } as const
const verticalPull = { lats: 1, biceps: 0.5 } as const
const calf = { calves: 1 } as const
const ATTRIBUTION: Readonly<Record<string, MuscleWeights>> = {
  barbell_back_squat: kneeDominant, dumbbell_goblet_squat: kneeDominant, kettlebell_goblet_squat: kneeDominant,
  bodyweight_squat: kneeDominant, tempo_split_squat: lunge, bodyweight_split_squat: lunge, reverse_lunge: lunge, walking_lunge: lunge,
  dumbbell_romanian_deadlift: hinge, barbell_romanian_deadlift: hinge,
  barbell_deadlift: { glutes: 1, quadriceps: 0.5, hamstrings: 0.5 },
  kettlebell_deadlift: { glutes: 1, quadriceps: 0.5, hamstrings: 0.5 },
  high_handle_trap_bar: { glutes: 1, quadriceps: 1, hamstrings: 0.5 },
  single_leg_hip_bridge: { glutes: 1, hamstrings: 0.5 },
  barbell_bench_press: press, barbell_floor_press: press, dumbbell_floor_press: press, push_up: press,
  barbell_overhead_press: overhead, dumbbell_overhead_press: overhead, pike_push_up: overhead,
  one_arm_dumbbell_row: row, chest_supported_dumbbell_row: row, cable_row: row, band_row: row,
  lat_pulldown: { ...verticalPull, trapezius: 0.5 }, pull_up: verticalPull, cable_triceps_pressdown: { triceps: 1 },
  single_leg_calf_raise: calf, bent_knee_calf_raise: calf, bodyweight_calf_raise: calf,
}

// Accept only these additional exact names where the muscle weights are known
// across the variants named by the alias. This does not assert exercise equivalence.
const LOG_ALIASES: Readonly<Record<string, MuscleWeights>> = {
  'trap bar deadlift': { glutes: 1, quadriceps: 0.5, hamstrings: 0.5 },
  'trap bar dl': { glutes: 1, quadriceps: 0.5, hamstrings: 0.5 },
  'bench': press, 'bench press': press, 'dumbbell bench press': press,
  'calf raise': calf, 'seated calf raise': calf, 'standing calf raise': calf,
  'biceps curl': { biceps: 1 }, 'barbell curl': { biceps: 1 }, 'dumbbell curl': { biceps: 1 },
  'barbell shrug': { trapezius: 1 }, 'dumbbell shrug': { trapezius: 1 },
  'leg extension': { quadriceps: 1 }, 'leg curl': { hamstrings: 1 }, 'hip thrust': { glutes: 1 },
  'sit up': { core: 1 }, 'crunch': { core: 1 },
}

type RecordValue = Record<string, unknown>
const object = (value: unknown): value is RecordValue => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const positive = (value: unknown, max = 10_000): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= max
const normalizedName = (value: string) => value.toLowerCase().trim().replace(/[-–—_]+/g, ' ').replace(/\s+/g, ' ')

function movementWeights(entry: RecordValue) {
  if (typeof entry.movementId === 'string' && MOVEMENT_CATALOG.some(item => item.id === entry.movementId)) {
    return Object.hasOwn(ATTRIBUTION, entry.movementId) ? ATTRIBUTION[entry.movementId] : null
  }
  const name = entry.name ?? entry.movement_name
  if (typeof name !== 'string') return null
  const normalized = normalizedName(name)
  if (Object.hasOwn(LOG_ALIASES, normalized)) return LOG_ALIASES[normalized]
  const candidates = MOVEMENT_CATALOG.filter(item => normalizedName(item.name) === normalized || normalizedName(item.id) === normalized)
  const matches = candidates.length ? candidates : getMovementsByAssessmentAlias(name)
  const mappings = matches.map(item => Object.hasOwn(ATTRIBUTION, item.id) ? ATTRIBUTION[item.id] : null)
  if (!mappings[0] || !mappings.every(mapping => JSON.stringify(mapping) === JSON.stringify(mappings[0]))) return null
  return mappings[0]
}

const WORK_ROLE = /^(?:working|priority_adaptation|secondary_adaptation|assistance_and_capacity)$/i
const WORK_TITLE = /\b(?:main (?:work|lift|strength)|work(?:ing)? sets?|top sets?|back[- ]?off sets?)\b/i
const PREPARATION = /\b(?:warm[ _-]*up|ramp[ _-]*up|(?:specific_)?preparation|cool[ _-]*down)\b/i
const phaseTexts = (value: RecordValue) => [value.role, value.phase, value.title, value.name, value.movement_name].filter((part): part is string => typeof part === 'string')

function recordedEffort(value: RecordValue, isUsable: (key: string) => boolean) {
  const rir = isUsable('rir') ? value.rir : null
  const effort = object(value.effort) && (value.effort.scope === 'set' || value.effort.scope === undefined)
    && ['RPE', 'effort_0_10', 'rir_based'].includes(String(value.effort.scale))
    && isUsable('effort.value') ? value.effort.value : null
  const rpe = effort ?? (isUsable('rpe') ? value.rpe : null)
  const knownRir = typeof rir === 'number' && Number.isFinite(rir) && rir >= 0 && rir <= 10 ? rir : null
  const knownRpe = typeof rpe === 'number' && Number.isFinite(rpe) && rpe >= 0 && rpe <= 10 ? rpe : null
  // A recorded set-effort cue can identify working intent in logs that omit
  // phase. The cutoffs are reporting heuristics and do not certify stimulus.
  return { recorded: knownRir !== null || knownRpe !== null,
    looksWorking: knownRir !== null ? knownRir <= 3 : knownRpe !== null && knownRpe >= 7 }
}

function readSets(value: RecordValue) {
  const arrays = [value.sets, value.set_details].filter(Array.isArray).filter(entries => entries.length)
  if (arrays.length > 1 && JSON.stringify(arrays[0]) !== JSON.stringify(arrays[1])) return { status: 'ambiguous' } as const
  return arrays.length ? { status: 'detailed', items: arrays[0], key: arrays[0] === value.sets ? 'sets' : 'set_details' } as const
    : { status: 'scalar' } as const
}

function anchor(day: string) {
  const timestamp = `${day}T00:00:00.000Z`
  const time = Date.parse(timestamp)
  if (!Number.isFinite(time) || new Date(time).toISOString() !== timestamp) throw new RangeError('Invalid training review date')
  return time
}
const dayAt = (time: number) => formatUTCAsLocalDateWithOffset(new Date(time).toISOString(), 0).padStart(10, '0')

function reportWeeks(startDate: string, observedThroughDate: string, today?: string) {
  const first = anchor(startDate)
  const last = anchor(observedThroughDate)
  const weeks = []
  for (let time = first; time <= last;) {
    const weekday = (new Date(time).getUTCDay() + 6) % 7
    const monday = time - weekday * DAY_MS
    const sunday = monday + 6 * DAY_MS
    const end = Math.min(last, sunday)
    const endsOn = dayAt(sunday)
    weeks.push({ startsOn: dayAt(monday), endsOn, observedStartsOn: dayAt(time), observedEndsOn: dayAt(end),
      observedDays: 1 + (end - time) / DAY_MS, completeWeek: time === monday && end === sunday && (!today || endsOn < today) })
    time = end + DAY_MS
  }
  return weeks
}

interface PhysicalAmounts {
  physicalSets: number
  recordedRepetitions: number
  setsWithUnknownRepetitions: number
  setsWithUnknownEffort: number
}
interface Amounts extends PhysicalAmounts { fractionalSets: number }
const emptyCounts = (): PhysicalAmounts => ({ physicalSets: 0, recordedRepetitions: 0, setsWithUnknownRepetitions: 0,
  setsWithUnknownEffort: 0 })
const emptyAmounts = (): Amounts => ({ ...emptyCounts(), fractionalSets: 0 })

function addCounts(value: PhysicalAmounts, count: number, reps: number | null, effortRecorded: boolean) {
  value.physicalSets += count
  if (reps !== null) value.recordedRepetitions += reps
  else value.setsWithUnknownRepetitions += count
  value.setsWithUnknownEffort += effortRecorded ? 0 : count
}

interface ExposureSource {
  userId: string
  workouts: HistoryWorkoutRow[]
  count: number | null
  asOf: string
  available: boolean
  complete: boolean
}

export function buildMonthlyTrainingExposure(source: ExposureSource, startDate: string, endDate: string, observedThroughDate: string, today?: string) {
  const windowDays = 1 + (anchor(endDate) - anchor(startDate)) / DAY_MS
  if (windowDays < 1 || windowDays > 31 || observedThroughDate < startDate || observedThroughDate > endDate) {
    throw new RangeError('Invalid training review window')
  }
  const weeks = reportWeeks(startDate, observedThroughDate, today)
  const observedDays = weeks.reduce((sum, week) => sum + week.observedDays, 0)
  const amounts = weeks.map(() => new Map<Muscle, Amounts>())
  const counted = emptyCounts()
  // One explanation per date and reason. Do not expose raw workout text or set identifiers.
  const notCounted = new Map<string, { date: string; status: string; reason: string }>()
  const gaps = weeks.map(() => false)
  const exclusions: Record<string, number> = {}
  const omit = (reason: string, week: number, evidenceGap = true) => {
    exclusions[reason] = (exclusions[reason] ?? 0) + 1
    if (evidenceGap && week >= 0) gaps[week] = true
  }
  const weekFor = (date: string) => weeks.findIndex(week => date >= week.observedStartsOn && date <= week.observedEndsOn)
  const resolved = resolveHistorySnapshot({ ...source, mode: 'current', revisions: [] })
  for (const issue of resolved.issues) omit(issue.reason, weekFor(source.workouts.find(row => row.id === issue.sourceId)?.workout_date ?? ''))
  const seenSetIds = new Set<string>()
  let usedCharacters = 0
  let retrievalComplete = source.available && source.complete && resolved.issues.length === 0
  for (const row of resolved.workouts) {
    const week = weekFor(row.workout_date)
    if (week < 0) { retrievalComplete = false; omit('workout_outside_window', week); continue }
    if (row.execution_status && row.execution_status !== 'completed') { omit('workout_not_completed', week, false); continue }
    const size = JSON.stringify(row.blocks ?? null).length
    if (size > WORKOUT_CHARACTER_LIMIT || usedCharacters + size > WORKOUT_TOTAL_CHARACTER_LIMIT) { omit('workout_size_limit', week); continue }
    usedCharacters += size
    const body = object(row.blocks) ? row.blocks.blocks : row.blocks
    if (!Array.isArray(body) || !body.length) { omit('unsupported_workout_blocks', week); continue }
    const root = Array.isArray(row.blocks) ? 'blocks' : 'blocks.blocks'
    const origin = (path: string, fallback = 'blocks') => historyFieldProvenance(row.capture_provenance, path, fallback).origin
    const uncertain = (value: string) => value === 'model_estimated' || value === 'copied_template' || value === 'imported_unverified'
    const explain = (code: string, reason: string) => {
      omit(code, week)
      const date = row.workout_date
      notCounted.set(date + reason, { date, status: 'logged, not counted yet', reason })
    }
    const excludeUncertain = (source: string) => explain('uncertain_quantity_provenance',
      source === 'imported_unverified' ? 'Imported quantities need review. Confirming the workout alone does not verify its sets or reps.'
        : 'Estimated or copied quantities cannot establish performed sets.')
    // The provenance reader checks exact paths. Visit each collection and its
    // item before descending so a confirmed child cannot upgrade its parent.
    const skipUncertain = (...paths: string[]) => {
      for (const path of paths) {
        const source = origin(path, path)
        if (uncertain(source)) { excludeUncertain(source); return true }
      }
      return false
    }

    const add = (weights: MuscleWeights, count: number, reps: number | null, working: boolean, sideFactor: number, effortRecorded: boolean) => {
      // Count the performed work once, before attributing it to multiple muscles.
      addCounts(counted, count, reps, effortRecorded)
      for (const [muscle, weight] of Object.entries(weights) as [Muscle, number][]) {
        const value = amounts[week].get(muscle) ?? emptyAmounts()
        addCounts(value, count, reps, effortRecorded)
        value.fractionalSets += (working ? weight * count * sideFactor : 0)
        amounts[week].set(muscle, value)
      }
    }

    const readEntry = (block: RecordValue, entry: unknown, path: string, shape: 'legacy' | 'segmented') => {
      if (!object(entry)) { omit('unsupported_workout_entry', week); return }
      if (entry.completed === false || entry.workStatus === 'unsure') { omit('not_confirmed_performed', week); return }
      if (phaseTexts(entry).some(text => PREPARATION.test(text))) { omit('preparation', week, false); return }
      if (skipUncertain(path)) return
      const working = [block.role, entry.role].some(role => typeof role === 'string' && WORK_ROLE.test(role))
        || [...phaseTexts(block), ...phaseTexts(entry)].some(text => WORK_TITLE.test(text))
      const value = shape === 'segmented' ? entry.performed : entry
      if (!object(value)) { omit('performed_quantity_missing', week); return }
      const fieldPath = shape === 'segmented' ? `${path}.performed` : path
      const details = readSets(value)
      if (details.status === 'ambiguous') { omit('ambiguous_set_details', week); return }
      if (skipUncertain('quantities', fieldPath)) return
      if (details.status === 'detailed' && skipUncertain(`${fieldPath}.${details.key}`)) return
      const weights = movementWeights(entry)
      if (!weights) return explain('unmapped_resistance_movement', 'The movement has no verified muscle mapping.')
      // Prefer explicit details, but a conflicting summary makes the dose uncertain.
      const countMismatch = details.status === 'detailed' && typeof value.sets === 'number'
        && value.sets !== details.items.reduce((sum, item) =>
          sum + (object(item) && positive(item.sets, 1000) ? item.sets : 1), 0)
      if (countMismatch) explain('set_count_mismatch',
        'The set count conflicts with the detailed log. Only the details contribute to physical volume.')
      const readAmount = (set: RecordValue, setPath: string, detailed: boolean) => {
        if (set.completed === false || set.workStatus === 'unsure') { omit('not_confirmed_performed', week); return }
        if (phaseTexts(set).some(text => PREPARATION.test(text))) { omit('preparation', week, false); return }
        if (detailed && skipUncertain(setPath)) return
        const count = positive(set.sets, 1000) ? set.sets : detailed && set.sets == null ? 1 : null
        if (!count) return explain('explicit_set_count_missing',
          working ? 'Set count is missing.' : 'Set count is missing. Identify the working sets separately from warm-ups.')
        if (set.sets != null && skipUncertain(`${setPath}.sets`)) return
        const side = object(set.unilateralConvention) ? set.unilateralConvention.side : null
        const singleSide = side === 'left' || side === 'right'
        const perSide = set.unilateralConvention === 'per_side' || set.unilateralConvention === true || set.perSide === true
        const perLeg = positive(set.reps_per_leg) ? set.reps_per_leg : null
        const repsKey = perLeg === null ? 'reps' : 'reps_per_leg'
        const repSource = origin(`${setPath}.${repsKey}`, 'quantities')
        if (repSource === 'imported_unverified') return excludeUncertain(repSource)
        const recordedReps = perLeg ?? (positive(set.reps) ? set.reps : null)
        if (perLeg === null && set.reps === 0) { omit('no_performed_repetitions', week, false); return }
        const effort = recordedEffort(set, key => !uncertain(origin(`${setPath}.${key}`, 'quantities')))
        const isWorking = effort.recorded ? effort.looksWorking
          : working || phaseTexts(set).some(text => WORK_ROLE.test(text) || WORK_TITLE.test(text))
        const id = set.id ?? set.setReportId
        if (typeof id === 'string' && id.length) {
          const key = id.toLowerCase()
          if (seenSetIds.has(key)) { omit('duplicate_set_identity', week); return }
          seenSetIds.add(key)
        }
        const legs = (set.legs === 1 || set.legs === 2) && !uncertain(origin(`${setPath}.legs`, 'quantities')) ? set.legs : null
        const multiplier = perLeg !== null || perSide ? legs : 1
        if (recordedReps === null || multiplier === null || uncertain(repSource)) {
          explain('exact_repetitions_unknown', 'Physical sets are included. Reps need a verified count and side convention.')
          add(weights, count, null, false, 1, effort.recorded)
          return
        }
        add(weights, count, count * recordedReps * multiplier, isWorking && !countMismatch,
          singleSide || legs === 1 ? 0.5 : 1, effort.recorded)
        if (!effort.recorded && !isWorking) explain('working_role_or_effort_unknown',
          'Physical sets and reps are included. Working-set credit needs a working label or set effort.')
        else if (!isWorking) omit('low_recorded_set_effort', week, false)
      }
      if (details.status === 'detailed') {
        for (const [index, set] of details.items.entries()) {
          if (object(set)) readAmount(set, `${fieldPath}.${details.key}[${index}]`, true)
          else omit('unsupported_set_detail', week)
        }
      } else readAmount(value, fieldPath, false)
    }

    for (const [index, block] of body.entries()) {
      if (!object(block)) { omit('unsupported_workout_block', week); continue }
      const blockType = block.block_type ?? block.type
      const blockPath = `${root}[${index}]`
      if (block.role === 'specific_preparation' || phaseTexts(block).some(text => PREPARATION.test(text))) {
        omit('preparation', week, false); continue
      }
      const representations = ['segments', 'movements', 'exercises'].filter(key => Array.isArray(block[key]))
      if (representations.length !== 1) { omit('unsupported_or_mixed_block_representation', week); continue }
      const [representation] = representations
      if (representation === 'exercises') { omit('prescription_without_recorded_actuals', week); continue }
      // Mixed conditioning sets are outside this benchmark. Round counts are
      // never interpreted as resistance sets or multiplied into explicit sets.
      if (blockType !== 'STRENGTH') { omit('outside_resistance_scope', week, false); continue }
      if (skipUncertain('blocks', root, blockPath, `${blockPath}.${representation}`)) continue
      if (representation === 'segments') {
        const segments = block.segments as unknown[]
        for (const [segmentIndex, segment] of segments.entries()) {
          if (!object(segment) || !Array.isArray(segment.events)) { omit('unsupported_segment', week); continue }
          const segmentPath = `${blockPath}.segments[${segmentIndex}]`
          if (skipUncertain(segmentPath, `${segmentPath}.events`)) continue
          for (const [eventIndex, entry] of segment.events.entries()) readEntry(block, entry,
            `${segmentPath}.events[${eventIndex}]`, 'segmented')
        }
      } else {
        const entries = block[representation] as unknown[]
        for (const [entryIndex, entry] of entries.entries()) readEntry(block, entry,
          `${blockPath}.${representation}[${entryIndex}]`, 'legacy')
      }
    }
  }

  const isBenchmarkMuscle = (muscle: Muscle) => REFERENCE_MUSCLES.some(measured => measured === muscle)
  const logged = new Set(amounts.flatMap(week => [...week.keys()]))
  const measuredMuscles = source.available && (logged.size > 0 || (retrievalComplete && !gaps.some(Boolean)))
    ? [...new Set<Muscle>([...REFERENCE_MUSCLES, ...logged])] : []
  const muscles = measuredMuscles.map(muscle => {
    const totals = emptyAmounts()
    const perWeek = weeks.map((week, index) => {
      const value = amounts[index].get(muscle) ?? emptyAmounts()
      for (const key of Object.keys(value) as (keyof Amounts)[]) totals[key] += value[key]
      const scored = week.completeWeek && isBenchmarkMuscle(muscle)
      const status = !week.completeWeek ? 'partial_week'
        : !isBenchmarkMuscle(muscle) ? 'reference_unavailable'
        : value.fractionalSets >= WEEKLY_REFERENCE ? 'reference_logged'
        : !retrievalComplete || gaps[index] ? 'insufficient_evidence'
        : value.fractionalSets === 0 ? 'no_qualifying_sets_logged' : 'below_reference_in_logs'
      return { ...week, ...value, referenceFractionalSets: scored ? WEEKLY_REFERENCE : null, status }
    })
    return { muscle, ...totals,
      proratedMonthlyFractionalSets: isBenchmarkMuscle(muscle) ? WEEKLY_REFERENCE * observedDays / 7 : null,
      completeWeeks: perWeek.filter(week => week.completeWeek).length,
      weeksWithReferenceLogged: isBenchmarkMuscle(muscle) ? perWeek.filter(week => week.status === 'reference_logged').length : null,
      weeks: perWeek }
  })
  const status = !source.available ? 'unavailable' : !retrievalComplete || gaps.some(Boolean) ? 'partial'
    : source.workouts.length ? logged.size ? 'available' : 'no_qualifying_records' : 'no_records'
  return { status, startDate, endDate, observedThroughDate, observedDays,
    counted: counted.physicalSets ? counted : null,
    coverage: { totalWorkouts: source.count, returnedWorkouts: source.workouts.length, retrievalComplete,
      loggingCoverage: 'unknown', exclusions, notCounted: [...notCounted.values()],
      partialWeeks: weeks.filter(week => !week.completeWeek).map(({ observedStartsOn, observedEndsOn }) => ({ observedStartsOn, observedEndsOn })) },
    benchmark: { purpose: 'low_volume_hypertrophy_reference', weeklyFractionalSets: WEEKLY_REFERENCE,
      measuredMuscles: REFERENCE_MUSCLES, movementCatalogVersion: MOVEMENT_CATALOG_VERSION,
      mappingVersion: 'monthly-resistance-exposure-2', source: 'https://doi.org/10.1007/s40279-025-02344-w',
      monthlyComparison: 'prorated_description_only', directWeight: 1, indirectWeight: 0.5,
      workingSetEvidence: { maxRepetitionsInReserve: 3, minReportedSetRpe: 7, unknownEffort: 'requires_explicit_working_role_or_label' },
      limitations: ['The pooled reference is population-level, with no muscle-specific maintenance or growth threshold.',
        'The set-effort cutoff is a reporting heuristic. Explicit working-set labels do not establish relative effort or adaptation.',
        'Separately logged left and right sets each contribute half of a bilateral-equivalent set to the reference comparison.',
        'Physical sets and known repetitions summarize the returned records. Compound sets appear in more than one row. Unlogged work remains unknown.'] }, muscles }
}

const workoutFields = 'id,user_id,workout_date,blocks,created_at,updated_at,execution_revision,execution_source,execution_status'

export async function readMonthlyTrainingExposure(database: SupabaseClient, userId: string, startDate: string, endDate: string,
  observedThroughDate: string, today?: string, asOf = new Date().toISOString()) {
  const result = (source: Omit<ExposureSource, 'userId' | 'asOf'>) => buildMonthlyTrainingExposure({ ...source, userId, asOf },
    startDate, endDate, observedThroughDate, today)
  const unavailable = () => result({ workouts: [], count: null, available: false, complete: false })
  try {
    const read = (fields: string) => database.from('workouts').select(fields, { count: 'exact' }).eq('user_id', userId)
      .gte('workout_date', startDate).lte('workout_date', observedThroughDate).lte('created_at', asOf)
      .order('workout_date', { ascending: true }).order('id', { ascending: true }).limit(WORKOUT_LIMIT)
    let rows = await read(`${workoutFields},capture_revision,capture_provenance,captured_at`)
    if (['42703', 'PGRST204'].includes(rows.error?.code ?? '') && /capture_revision|capture_provenance|captured_at/.test(rows.error?.message ?? '')) {
      rows = await read(workoutFields)
    }
    const workouts = rows.data as unknown as HistoryWorkoutRow[] | null
    if (rows.error || !Array.isArray(workouts) || workouts.length > WORKOUT_LIMIT || workouts.some(row => row.user_id !== userId
      || typeof row.id !== 'string' || typeof row.workout_date !== 'string' || row.workout_date < startDate || row.workout_date > observedThroughDate)
      || new Set(workouts.map(row => row.id)).size !== workouts.length) return unavailable()
    const count = rows.count !== null && Number.isSafeInteger(rows.count) && rows.count >= workouts.length ? rows.count : null
    return result({ workouts, count, complete: count === workouts.length, available: true })
  } catch {
    return unavailable()
  }
}
