import { formatUTCAsLocalDateInZone, getZonedDateWindow } from '../timezone-utils'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CoachingContextError, contextObject } from './coaching-context'
import { assertVerifiedContextPrincipal, type AuthorizeContextRequest, type ContextToolPolicy } from './coaching-context-tool'
import { readDailyProgramming } from './daily-programming-review'
import { readMonthlyTrainingAdherence } from './monthly-training-adherence'
import { readMonthlyTrainingExposure } from './monthly-training-exposure'
import { findAssessmentDefinition, METRIC_DEFINITIONS, normalizeMetricValue } from './adaptive-programming-contracts'
import type { PlanningOutcome } from './planning-intent'
import { isComparableIntentBaseline } from './planning-intent-server'
import { decodeCoachWeeklyIntent } from './rolling-weekly-api'
import { stableStringify } from './rolling-weekly-contracts'

export const monthlyTrainingReviewTool = {
  name: 'get_monthly_training_review',
  description: 'Review a local calendar month of the authenticated athlete’s saved training. Report daily prescription decisions, linked completion and differences separately from accepted-week follow-through, then logged resistance sets and reps by muscle and week. The research comparison is a low-volume hypertrophy reference. Personal maintenance and improvement require comparable outcome evidence. Preserve missing and partial coverage. Use the athlete’s known IANA timezone or ask for it.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['month', 'timezone'],
    properties: {
      month: { type: 'string', pattern: '^[0-9]{4}-(0[1-9]|1[0-2])$', description: 'Local calendar month (YYYY-MM). The current month returns a month-to-date review.' },
      timezone: { type: 'string', maxLength: 100, description: 'Athlete’s named IANA timezone, such as America/Chicago.' },
    },
  },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
} as const

export function parseMonthlyTrainingReviewWindow(input: unknown, readAt: string) {
  if (!contextObject(input) || Object.keys(input).some(key => key !== 'month' && key !== 'timezone')
    || typeof input.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month)
    || typeof input.timezone !== 'string') {
    throw new CoachingContextError(400, 'Supply a calendar month (YYYY-MM) and a named IANA timezone')
  }
  const startDate = input.month + '-01'
  let localToday: string
  try {
    localToday = formatUTCAsLocalDateInZone(readAt, input.timezone)
  } catch {
    throw new CoachingContextError(400, 'Supply a named IANA timezone')
  }
  if (startDate > localToday) throw new CoachingContextError(400, 'Select the current month or a past month')

  // Use UTC only as a calendar for the requested civil date. The athlete’s
  // current local date comes from the IANA zone, independently of the host.
  const lastDay = new Date(startDate + 'T00:00:00.000Z')
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0)
  const endDate = lastDay.toISOString().slice(0, 10)
  try {
    const { timezone } = getZonedDateWindow(startDate, endDate, input.timezone, 31)
    return {
      month: input.month, timezone, startDate, endDate, localToday,
      observedThroughDate: localToday < endDate ? localToday : endDate,
      monthClosed: localToday > endDate,
    }
  } catch {
    throw new CoachingContextError(400, 'Supply a valid local calendar month and a named IANA timezone')
  }
}

type ReviewWindow = ReturnType<typeof parseMonthlyTrainingReviewWindow>
type Adherence = Awaited<ReturnType<typeof readMonthlyTrainingAdherence>>
type OwnedRow = Record<string, unknown> & { id: string; user_id: string }
type ReadResult = { data: unknown; error: unknown; count: number | null }
type LinkedOutcome = PlanningOutcome & {
  measurement: NonNullable<PlanningOutcome['measurement']>
  baseline: Extract<PlanningOutcome['baseline'], { status: 'referenced' }>
}

const PLAN_LIMIT = 512
const OBSERVATION_LIMIT = 128
const GROUP_FIELDS = 'id,user_id,status,verification_status,verified_by,source_kind,source_system,workout_id,prescribed_session_id,observed_at,assessment_definition_id,protocol_version,comparison_modifiers,metadata'

function unassessed(reason: string) {
  return { status: 'not_assessed' as const, improvement: null, reason }
}

// A truncated result cannot establish that a binding or measurement is unique.
async function ownedEvidence(query: PromiseLike<ReadResult>, owner: string, limit: number) {
  const { data, error, count } = await query
  if (error || !Array.isArray(data) || count !== data.length || data.length > limit
    || data.some(row => !contextObject(row) || row.user_id !== owner || typeof row.id !== 'string' || !row.id.trim())
    || new Set(data.map(row => row.id)).size !== data.length) return null
  return data as OwnedRow[]
}

function linkedOutcome(outcome: PlanningOutcome): outcome is LinkedOutcome {
  return outcome.goal.status === 'active' && outcome.measurement !== null && outcome.baseline.status === 'referenced'
}

// Adherence verifies the prescribed rows against the accepted manifests, but
// exposes only an aggregate link flag. Resolve the same effective versions here.
async function readScheduleOutcome(db: SupabaseClient, owner: string, window: ReviewWindow, readAt: string) {
  const { startDate, observedThroughDate, timezone } = window
  const observation = getZonedDateWindow(startDate, observedThroughDate, timezone, 31)
  const plans = await ownedEvidence(db.from('training_plan_versions')
    .select('id,user_id,program_id,status,accepted_at,plan_mode,window_start,window_end', { count: 'exact' })
    .eq('user_id', owner).in('status', ['accepted', 'superseded'])
    .lt('accepted_at', observation.endUtcExclusive).lte('accepted_at', readAt)
    .order('accepted_at', { ascending: true }).order('id', { ascending: true }).limit(PLAN_LIMIT), owner, PLAN_LIMIT)
  if (!plans?.length) return null

  const timeline: Array<{ id: string; program: string; accepted: number; from: string; start: string | null; end: string | null }> = []
  for (const row of plans) {
    if (typeof row.program_id !== 'string' || !row.program_id || typeof row.accepted_at !== 'string'
      || (row.status !== 'accepted' && row.status !== 'superseded')) return null
    const accepted = Date.parse(row.accepted_at)
    if (!Number.isFinite(accepted) || accepted > Date.parse(readAt) || accepted >= Date.parse(observation.endUtcExclusive)) return null
    const acceptedOn = formatUTCAsLocalDateInZone(row.accepted_at, timezone)
    const legacy = row.plan_mode === 'legacy_eight_week' && row.window_start === null && row.window_end === null
    if (!legacy && (row.plan_mode !== 'rolling_weekly' || typeof row.window_start !== 'string' || typeof row.window_end !== 'string')) return null
    const start = typeof row.window_start === 'string' ? row.window_start : null
    const end = typeof row.window_end === 'string' ? row.window_end : null
    const from = start && start > acceptedOn ? start : acceptedOn
    timeline.push({ id: row.id, program: row.program_id, accepted, from, start, end })
  }

  // A newer effective version permanently supersedes its predecessor, even
  // after the newer week's window ends. Legacy versions can also supersede it.
  const weeks = timeline.filter(plan => {
    if (!plan.start || !plan.end) return false
    const first = plan.from < startDate ? startDate : plan.from
    return first <= observedThroughDate && first <= plan.end && !timeline.some(other =>
      other.program === plan.program && other.accepted > plan.accepted && other.from <= first)
  })
  if (!weeks.length) return null
  const manifests = await ownedEvidence(db.from('training_plan_versions')
    .select('id,user_id,intent', { count: 'exact' }).eq('user_id', owner).in('id', weeks.map(week => week.id))
    .order('id', { ascending: true }).limit(PLAN_LIMIT), owner, PLAN_LIMIT)
  if (!manifests || manifests.length !== weeks.length) return null

  const bindings = new Map<string, LinkedOutcome>()
  for (const week of weeks) {
    const manifest = manifests.find(row => row.id === week.id)
    const decoded = manifest && decodeCoachWeeklyIntent(manifest.intent)
    if (!decoded || decoded.plan.windowStart !== week.start || decoded.plan.windowEnd !== week.end) return null
    for (const outcome of decoded.plan.directionSnapshot.trainingIntent?.content.outcomes ?? []) {
      if (!linkedOutcome(outcome)) continue
      const key = stableStringify([outcome.goal.id, outcome.baseline.observationId, outcome.measurement, outcome.binding])
      bindings.set(key, outcome)
    }
  }
  return bindings.size === 1 ? [...bindings.values()][0] : null
}

function measurementMethod(outcome: LinkedOutcome) {
  const modifiers = outcome.binding.assessmentContext?.techniqueModifiers
  if (!modifiers || modifiers.length !== 1) return null
  const method = modifiers[0]
  if (!/^[a-z0-9][a-z0-9._:-]*$/i.test(method)
    || /(^|[._:-])(unknown|unspecified|unconfirmed|unverified|undefined|missing|none|null|other|unsure|n[._:-]?a)([._:-]|$)/i.test(method)) return null
  return method
}

function comparableDate(row: OwnedRow, owner: string, outcome: LinkedOutcome, timezone: string, cutoff: number) {
  if (row.user_id !== owner || !contextObject(row.metadata) || row.metadata.goalId !== outcome.goal.id
    || !isComparableIntentBaseline(row, owner, outcome)) return null
  const instant = row.observed_at
  if (typeof instant !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(instant)) return null
  const timestamp = Date.parse(instant)
  const day = instant.slice(0, 10)
  if (!Number.isFinite(timestamp) || timestamp > cutoff || day.startsWith('0000')
    || new Date(day + 'T00:00:00.000Z').toISOString().slice(0, 10) !== day) return null
  return formatUTCAsLocalDateInZone(instant, timezone)
}

async function currentExecutions(db: SupabaseClient, owner: string, groups: OwnedRow[]) {
  const ids = new Set<string>()
  for (const group of groups) {
    if (group.source_kind !== 'coach_completion') continue
    if (typeof group.workout_id !== 'string' || !group.workout_id
      || typeof group.prescribed_session_id !== 'string' || !group.prescribed_session_id) return false
    ids.add(group.workout_id)
  }
  if (!ids.size) return true
  const workouts = await ownedEvidence(db.from('workouts')
    .select('id,user_id,capture_revision,execution_revision', { count: 'exact' })
    .eq('user_id', owner).in('id', [...ids]).order('id', { ascending: true }).limit(ids.size), owner, ids.size)
  return workouts !== null && workouts.length === ids.size && workouts.every(row =>
    ids.has(row.id) && row.capture_revision === 1 && row.execution_revision === 0)
}

async function compareGoalResults(db: SupabaseClient, owner: string, window: ReviewWindow, readAt: string, outcome: LinkedOutcome) {
  const { measurement, goal } = outcome
  const { metricId, unit, protocol, assessmentDefinition } = measurement
  const definition = findAssessmentDefinition(assessmentDefinition.id, assessmentDefinition.version)
  const direction = METRIC_DEFINITIONS[metricId]?.direction
  if (!definition || definition.primaryMetricId !== metricId || !definition.allowedUnits.includes(unit)
    || !definition.allowedSemanticRoles.includes('direct_outcome') || definition.protocol.id !== protocol.id
    || definition.protocol.version !== protocol.version || !direction || direction === 'context_only') {
    return unassessed('unsupported_goal_measurement')
  }
  const method = measurementMethod(outcome)
  if (!method) return unassessed('measurement_method_unknown_or_ambiguous')

  const { startDate, observedThroughDate, timezone } = window
  const cutoff = Date.parse(readAt)
  const bounds = getZonedDateWindow(startDate, observedThroughDate, timezone, 31)
  const groupQuery = () => db.from('performance_observation_groups').select(GROUP_FIELDS, { count: 'exact' })
    .eq('user_id', owner).eq('status', 'complete').eq('verification_status', 'athlete_confirmed')
    .eq('verified_by', owner).eq('assessment_definition_id', assessmentDefinition.id).eq('protocol_version', protocol.version)
  const baselineId = outcome.baseline.observationId
  const baselineRows = await ownedEvidence(groupQuery().eq('id', baselineId).limit(1), owner, 1)
  const base = baselineRows?.[0]
  if (!base || base.id !== baselineId) return unassessed('referenced_baseline_unavailable')
  const baselineDate = comparableDate(base, owner, outcome, timezone, cutoff)
  if (!baselineDate || baselineDate >= observedThroughDate) return unassessed('baseline_not_comparable_or_not_earlier')

  const monthly = await ownedEvidence(groupQuery().gte('observed_at', bounds.startUtc)
    .lt('observed_at', bounds.endUtcExclusive).lte('observed_at', readAt)
    .order('observed_at', { ascending: true }).order('id', { ascending: true }).limit(OBSERVATION_LIMIT), owner, OBSERVATION_LIMIT)
  if (!monthly) return unassessed('monthly_observations_unavailable')
  const candidates = monthly.flatMap(group => {
    if (group.id === base.id || group.source_kind !== base.source_kind || group.source_system !== base.source_system) return []
    const date = comparableDate(group, owner, outcome, timezone, cutoff)
    return date && date >= startDate && date <= observedThroughDate && date > baselineDate ? [{ group, date }] : []
  })
  if (!candidates.length) return unassessed('no_comparable_monthly_follow_up')

  const groupIds = [baselineId, ...candidates.map(candidate => candidate.group.id)]
  const values = await ownedEvidence(db.from('performance_observation_values')
    .select('id,user_id,group_id,status,semantic_role,metric_id,unit,value_numeric', { count: 'exact' })
    .eq('user_id', owner).in('group_id', groupIds).eq('status', 'complete').eq('semantic_role', 'direct_outcome')
    .eq('metric_id', metricId).eq('unit', unit).order('id', { ascending: true }).limit(groupIds.length), owner, groupIds.length)
  if (!values) return unassessed('measurement_values_unavailable_or_ambiguous')
  const results = new Map<string, number>()
  for (const row of values) {
    if (typeof row.group_id !== 'string' || !groupIds.includes(row.group_id) || row.user_id !== owner
      || row.status !== 'complete' || row.semantic_role !== 'direct_outcome' || row.metric_id !== metricId || row.unit !== unit
      || results.has(row.group_id)) return unassessed('measurement_values_inconsistent_or_ambiguous')
    const value = row.value_numeric
    if (typeof value !== 'number' || !Number.isFinite(value)) return unassessed('invalid_measurement_value')
    const normalized = normalizeMetricValue({ metricId, unit, value })
    if (!normalized || normalized.value < definition.valueRange.min
      || (definition.valueRange.max !== null && normalized.value > definition.valueRange.max)) {
      return unassessed('measurement_outside_valid_range')
    }
    results.set(row.group_id, value)
  }
  const baselineValue = results.get(baselineId)
  if (baselineValue === undefined) return unassessed('baseline_direct_measurement_missing')
  const eligible = candidates.filter(candidate => results.has(candidate.group.id))
  if (eligible.length !== 1) return unassessed(eligible.length ? 'ambiguous_monthly_follow_up' : 'no_direct_monthly_follow_up')
  const { group, date } = eligible[0]
  if (!await currentExecutions(db, owner, [base, group])) return unassessed('measurement_execution_unverified')
  const baseline = { observationId: baselineId, date: baselineDate, value: baselineValue }
  const followUp = { observationId: group.id, date, value: results.get(group.id)! }
  const delta = followUp.value - baseline.value
  if (!Number.isFinite(delta)) return unassessed('invalid_measurement_delta')
  return {
    status: 'assessed' as const, improvement: direction === 'lower_is_better' ? delta < 0 : delta > 0,
    goalId: goal.id, metric: metricId, unit, protocol: protocol.id, method, baseline, followUp, delta,
  }
}

async function readGoalOutcomes(db: SupabaseClient, owner: string, window: ReviewWindow, readAt: string, adherence: Adherence) {
  if (adherence.baselineLink === 'none_in_verified_schedule') return unassessed('no_linked_baseline')
  if (adherence.baselineLink !== 'referenced') return unassessed('goal_binding_unavailable')
  if (!Array.isArray(adherence.gaps)) return unassessed('comparable_observations_not_read')
  try {
    if (adherence.gaps.some(gap => gap === 'accepted_schedule_incomplete' || gap === 'overlapping_accepted_programs')) {
      return unassessed('accepted_schedule_incomplete_or_ambiguous')
    }
    const outcome = await readScheduleOutcome(db, owner, window, readAt)
    if (!outcome) return unassessed('goal_binding_missing_or_ambiguous')
    return await compareGoalResults(db, owner, window, readAt, outcome)
  } catch {
    // Optional measurement evidence must not take down the rest of the review.
    return unassessed('goal_evidence_unavailable')
  }
}

export async function readMonthlyTrainingReview(db: SupabaseClient, ownerId: string,
  window: ReturnType<typeof parseMonthlyTrainingReviewWindow>, readAt: string) {
  const { startDate, endDate, observedThroughDate, timezone, localToday } = window
  const [adherence, resistanceExposure, dailyProgramming] = await Promise.all([
    readMonthlyTrainingAdherence(db, ownerId, startDate, endDate, observedThroughDate, timezone, localToday, readAt),
    readMonthlyTrainingExposure(db, ownerId, startDate, endDate, observedThroughDate, localToday, readAt),
    readDailyProgramming(db, ownerId, startDate, observedThroughDate, readAt),
  ])
  return {
    schemaVersion: 1,
    readAt,
    window,
    adherence,
    dailyProgramming,
    resistanceExposure,
    goalOutcomes: await readGoalOutcomes(db, ownerId, window, readAt, adherence),
    interpretations: {
      dailyProgramming: 'Decisions use presented Today days. Linked coverage uses accepted non-rest days. Keep reviewed weeks separate. Reported means evidence exists, not exact compliance. Missing quantities, unreported work and pre-journal days are unknown. Corrected mappings require review.',
      adherence: 'Chat weeks count toward dated coverage. Report chatSessionsThroughDate separately from linked session follow-through. Never infer completion from a matching date. Reviewed sets compare reported bilateral fixed-rep working sets at prescribed set numbers in linked v3 sessions without optional tails. Extra sets and intensity are outside this comparison. Unreported work is unknown.',
      exposure: 'Report counted totals once. Do not sum muscle rows. Keep partial weeks visible. For coverage.notCounted show the date, “logged, not counted yet” and the reason. Missing evidence is unknown, never zero.',
      outcomes: 'Improvement requires dated baseline and follow-up results with the same goal, protocol, unit and method. Keep jump and sprint measurements from different or unknown methods separate. Never infer progress from exposure or completion.',
    },
  }
}

export function createMonthlyTrainingReviewTool(authorize: AuthorizeContextRequest, policy: ContextToolPolicy) {
  return { async call(input: unknown) {
    const { principal, db } = await authorize()
    assertVerifiedContextPrincipal(principal, policy)
    const readAt = new Date().toISOString()
    // Keep input validation ahead of identity lookups, as in the hosted tool.
    const window = parseMonthlyTrainingReviewWindow(input, readAt)
    const identity = await db.auth.getUser()
    if (identity.error || identity.data.user?.id !== principal.subject) {
      throw new CoachingContextError(401, 'Authenticated subject mismatch')
    }
    const payload = { review: await readMonthlyTrainingReview(db, principal.subject, window, readAt) }
    return { structuredContent: payload, content: [{ type: 'text' as const, text: JSON.stringify(payload) }], isError: false }
  } }
}
