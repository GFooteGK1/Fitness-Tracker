import type { SupabaseClient } from '@supabase/supabase-js'
import { mondayFor, projectChatWeek } from './chat-training-week'
import { formatUTCAsLocalDateInZone, formatUTCAsLocalDateWithOffset, getZonedDateWindow } from '../timezone-utils'
import { contextObject } from './coaching-context'
import { decodeCoachWeeklyIntent } from './rolling-weekly-api'
import { stableStringify } from './rolling-weekly-contracts'
import { parseReviewedSession, reviewedSessionActivities } from './reviewed-session-contract'
import { parseReviewedSetReport } from './reviewed-set-report'

const DAY_MS = 86_400_000
const PLAN_LIMIT = 512
const SLOT_LIMIT = 512
type Row = Record<string, unknown>
type OwnedRow = Row & { user_id: string; id: string }
type Source = { data: unknown; error: unknown; count: number | null }
type Plan = {
  id: string
  programId: string
  acceptedAt: number
  effectiveFrom: string
  windowStart: string | null
  windowEnd: string | null
}
type Slot = {
  id: string
  date: string | null
  state: 'planned' | 'skipped' | 'completed'
  workoutId: string | null
  carriedExecution: boolean
  executionPlan: string
  reviewedCompletion: boolean
  changedAfterRead: boolean
  legacySchedule: boolean
  hasReports: boolean
  index: number
  prescription: unknown
}

function counts() {
  return {
    acceptedPlanDays: 0,
    chatSessionsThroughDate: 0,
    observedDaysWithoutVerifiedSchedule: 0,
    scheduledThroughDate: 0,
    savedLegacySessionsThroughDate: 0,
    upcoming: 0,
    completedLinked: 0,
    completedLate: 0,
    completedCarriedForward: 0,
    completedOutsideMonth: 0,
    completedAfterObservationDate: 0,
    skipped: 0,
    noLinkedRecord: 0,
    unfinalizedEvidence: 0,
    openToday: 0,
    unverifiedCompletion: 0,
  }
}

type Counts = ReturnType<typeof counts>
type WeekCounts = Counts & { startsOn: string; endsOn: string }

export type MonthlyTrainingAdherence = {
  baselineLink: 'none_in_verified_schedule' | 'referenced' | 'unknown'
  reviewedSets: Awaited<ReturnType<typeof compareReviewedSets>> | null
  status: 'available' | 'partial' | 'unavailable' | 'no_accepted_plan'
  totals: Counts | null
  followThrough: {
    linkedCompletions: number
    sessionsDueForReview: number
    recordedCompletionRatio: number | null
  } | null
  weeks: WeekCounts[]
  gaps: string[]
}

async function ownedRows(query: PromiseLike<Source>, owner: string): Promise<OwnedRow[] | null> {
  try {
    const result = await query
    if (result.error || !Array.isArray(result.data) || result.count !== result.data.length
      || result.data.some(row => !contextObject(row) || row.user_id !== owner || typeof row.id !== 'string' || !row.id)) return null
    return result.data as OwnedRow[]
  } catch {
    return null
  }
}

// Compare the actual set reports bound to the execution session. An unrelated
// workout on the same day, or a second set outside the prescription, cannot
// fill a missing planned set. No load, technique or improvement is inferred.
async function compareReviewedSets(db: SupabaseClient, owner: string, linked: Slot[], cutoff: number | null) {
  const eligible = linked.flatMap(slot => {
    if (!slot.reviewedCompletion || slot.legacySchedule) return []
    const session = parseReviewedSession(slot.prescription)
    if (!session || session.content.optionalTail) return []
    const targets = reviewedSessionActivities(session.content).flatMap(activity =>
      activity.role === 'working' && activity.work.kind === 'repetitions' && activity.work.sides === 1
        ? [{ activityId: activity.id, movementId: activity.movementId, sets: activity.sets, range: activity.work.repetitions }] : [])
    return targets.length ? [{ slot, targets }] : []
  })
  const scope = { linkedSessions: linked.length, eligibleSessions: eligible.length }
  if (!eligible.length) return { ...scope, status: 'no_eligible_sessions', movements: [] }
  const sessions = new Map(eligible.map(({ slot }) => [slot.id, slot]))
  const unavailable = { ...scope, status: 'unavailable', movements: null }
  if (sessions.size !== eligible.length || eligible.reduce((sum, row) => sum + row.targets.length, 0) > 128
    || eligible.some(row => row.targets.some(target => target.movementId.length > 160))) return unavailable
  const reports = await ownedRows(db.from('coach_reviewed_set_reports')
    .select('id,user_id,prescribed_session_id,plan_version_id,activity_id,set_number,side,revision,report,created_at', { count: 'exact' })
    .eq('user_id', owner).in('prescribed_session_id', [...sessions.keys()])
    .order('revision', { ascending: true }).order('id', { ascending: true }).limit(2000), owner)
  if (!reports || reports.length > 2000 || new Set(reports.map(row => row.id)).size !== reports.length) return unavailable
  const key = (session: string, activity: string, set: number, side: string) => JSON.stringify([session, activity, set, side])
  const latest = new Map<string, NonNullable<ReturnType<typeof parseReviewedSetReport>>>()
  for (const row of reports) {
    const session = sessions.get(String(row.prescribed_session_id))
    const report = parseReviewedSetReport(row.report)
    if (!session || session.executionPlan !== row.plan_version_id || !report || row.activity_id !== report.activityId
      || row.side !== report.side || row.set_number !== report.setNumber || row.revision !== report.revision
      || typeof row.created_at !== 'string' || timestampAfterRead(row.created_at, cutoff)
      || timestampAfterRead(report.performedAt, cutoff)) return unavailable
    const id = key(session.id, report.activityId, report.setNumber, report.side)
    if (report.revision !== (latest.get(id)?.revision ?? 0) + 1) return unavailable
    latest.set(id, report)
  }
  const movements = eligible.flatMap(({ slot, targets }) => targets.map(target => {
    let performedSets = 0, recordedReps = 0, setsWithinRepRange = 0, unreportedSets = 0, unknownReps = 0, explicitlySkipped = 0
    for (let set = 1; set <= target.sets; set++) {
      const report = latest.get(key(slot.id, target.activityId, set, 'both'))
      if (!report) { unreportedSets++; continue }
      if (report.status === 'not_performed') { explicitlySkipped++; continue }
      performedSets++
      if (report.repetitions === null) { unknownReps++; continue }
      recordedReps += report.repetitions
      if (report.repetitions >= target.range.min && report.repetitions <= target.range.max) setsWithinRepRange++
    }
    return { scheduledDate: slot.date, movementId: target.movementId, plannedSets: target.sets,
      plannedRepsPerSet: target.range, performedSets, recordedReps, setsWithinRepRange, unreportedSets, unknownReps, explicitlySkipped }
  }))
  const partial = linked.length !== eligible.length || movements.some(row => row.unreportedSets || row.unknownReps)
  return { ...scope, status: partial ? 'partial' : 'available', movements }
}

function dateKey(instant: number) {
  return formatUTCAsLocalDateWithOffset(new Date(instant).toISOString(), 0).padStart(10, '0')
}

function timestampAfterRead(value: unknown, cutoff: number | null) {
  if (cutoff === null || value === null || value === undefined) return false
  const timestamp = typeof value === 'string' ? Date.parse(value) : NaN
  return !Number.isFinite(timestamp) || timestamp > cutoff
}

function readPlan(row: OwnedRow, timezone: string): Plan | null {
  const acceptedAt = typeof row.accepted_at === 'string' ? Date.parse(row.accepted_at) : NaN
  if (typeof row.program_id !== 'string' || !row.program_id || !Number.isFinite(acceptedAt)
    || (row.status !== 'accepted' && row.status !== 'superseded')) return null
  const acceptedOn = formatUTCAsLocalDateInZone(new Date(acceptedAt).toISOString(), timezone)
  if (row.plan_mode === 'legacy_eight_week' && row.window_start === null && row.window_end === null) {
    return { id: row.id, programId: row.program_id, acceptedAt, effectiveFrom: acceptedOn, windowStart: null, windowEnd: null }
  }
  if (row.plan_mode !== 'rolling_weekly' || typeof row.window_start !== 'string' || typeof row.window_end !== 'string') return null
  const start = Date.parse(row.window_start)
  const end = Date.parse(row.window_end)
  if (!Number.isFinite(start) || !Number.isFinite(end) || dateKey(start) !== row.window_start || dateKey(end) !== row.window_end
    || new Date(start).getUTCDay() !== 1 || end - start !== 6 * DAY_MS) return null
  return { id: row.id, programId: row.program_id, acceptedAt, effectiveFrom: acceptedOn > row.window_start ? acceptedOn : row.window_start,
    windowStart: row.window_start, windowEnd: row.window_end }
}

function readSlots(plan: Plan, rows: OwnedRow[], manifest: OwnedRow | undefined, cutoff: number | null) {
  if (!manifest) return null
  const slots: Slot[] = []
  const ids = new Set<string>()
  for (const row of rows) {
    const date = row.scheduled_date
    if (row.program_id !== plan.programId || typeof row.execution_plan_version_id !== 'string' || !row.execution_plan_version_id
      || ids.has(row.id) || typeof row.session_index !== 'number'
      || !Number.isSafeInteger(row.session_index) || row.session_index < 1 || typeof row.has_reports !== 'boolean'
      || (date !== null && (typeof date !== 'string' || !Number.isFinite(Date.parse(date)) || dateKey(Date.parse(date)) !== date))
      || (plan.windowStart !== null && (date === null || date < plan.windowStart || date > plan.windowEnd!))
      || (row.status !== 'planned' && row.status !== 'skipped' && row.status !== 'completed')
      || (row.completed_workout_id !== null && typeof row.completed_workout_id !== 'string')
      || (row.status !== 'completed' && row.completed_workout_id !== null)) return null
    ids.add(row.id)
    slots.push({ id: row.id, date, state: row.status, workoutId: row.completed_workout_id,
      carriedExecution: row.execution_plan_version_id !== plan.id,
      executionPlan: row.execution_plan_version_id, reviewedCompletion: row.completion_contract_version === 3,
      changedAfterRead: timestampAfterRead(row.updated_at, cutoff),
      legacySchedule: plan.windowStart === null,
      hasReports: row.has_reports, index: row.session_index, prescription: row.prescription })
  }
  if (!slots.length) return null
  if (plan.windowStart === null) return { slots, baselineLinked: null }
  try {
    const decoded = decodeCoachWeeklyIntent(manifest.intent)
    if (!decoded || decoded.plan.windowStart !== plan.windowStart || decoded.plan.windowEnd !== plan.windowEnd
      || decoded.plan.scheduledSessions.length !== slots.length) return null
    slots.sort((a, b) => a.index - b.index)
    const baselineLinked = decoded.plan.directionSnapshot.trainingIntent?.content.outcomes.some(outcome =>
      outcome.goal.status === 'active' && outcome.measurement && outcome.baseline.status === 'referenced') ?? false
    return decoded.plan.scheduledSessions.every((expected, index) => slots[index].index === index + 1
      && slots[index].date === expected.scheduledDate
      && stableStringify(slots[index].prescription) === stableStringify(expected.prescription)) ? { slots, baselineLinked } : null
  } catch {
    return null
  }
}

function unavailable(gap: string): MonthlyTrainingAdherence {
  return { status: 'unavailable', baselineLink: 'unknown', totals: null, followThrough: null, reviewedSets: null, weeks: [], gaps: [gap] }
}

/** Current saved records describing dated sessions in the accepted historical schedule. */
export async function readMonthlyTrainingAdherence(database: SupabaseClient, userId: string,
  startDate: string, endDate: string, observedThroughDate: string, timezone = 'UTC',
  today?: string, readAt?: string): Promise<MonthlyTrainingAdherence> {
  const window = getZonedDateWindow(startDate, endDate, timezone, 31)
  const observation = getZonedDateWindow(startDate, observedThroughDate, timezone, 31)
  const cutoff = readAt === undefined ? null : Date.parse(readAt)
  if (observedThroughDate > endDate) throw new RangeError('Observation date is outside the review window')
  if (cutoff !== null && !Number.isFinite(cutoff)) throw new RangeError('Review read time is invalid')
  const planQuery = database.from('training_plan_versions')
    .select('id,user_id,program_id,status,accepted_at,plan_mode,window_start,window_end', { count: 'exact' })
    .eq('user_id', userId).in('status', ['accepted', 'superseded']).lt('accepted_at', observation.endUtcExclusive)
  if (readAt) planQuery.lte('accepted_at', readAt)
  const planRows = await ownedRows(planQuery.order('accepted_at', { ascending: true })
    .order('id', { ascending: true }).limit(PLAN_LIMIT), userId)
  if (!planRows) return unavailable('accepted_plan_history_unavailable')

  const plans = planRows.map(row => readPlan(row, timezone))
  if (plans.some(plan => !plan) || new Set(planRows.map(row => row.id)).size !== planRows.length) {
    return unavailable('accepted_plan_timeline_invalid')
  }
  const days = Array.from({ length: window.days }, (_, index) => Date.parse(startDate) + index * DAY_MS)
  const mondays = [...new Set(days.map(day => mondayFor(dateKey(day))))]
  const chatQuery = database.from('chat_training_weeks')
    .select('user_id,starts_on,version,week,basis,revision,activated_at', { count: 'exact' })
    .eq('user_id', userId).in('starts_on', mondays).lt('activated_at', observation.endUtcExclusive)
  if (readAt) chatQuery.lte('activated_at', readAt)
  const chat = await Promise.resolve(chatQuery.limit(mondays.length)).catch(() => null)
  if (!chat || chat.error || !Array.isArray(chat.data) || chat.data.length !== chat.count) return unavailable('chat_schedule_unavailable')
  const chatDays = new Map<string, boolean>()
  for (const row of chat.data) {
    if (row.user_id !== userId || !mondays.includes(row.starts_on)) return unavailable('chat_schedule_invalid')
    const schedule = projectChatWeek(row, row.starts_on)
    if (!schedule) return unavailable('chat_schedule_invalid')
    const { effectiveFrom, endsOn } = schedule.scheduleWindow
    for (const day of days) {
      const date = dateKey(day)
      if (date >= effectiveFrom && date <= endsOn) {
        if (chatDays.has(date)) return unavailable('chat_schedule_conflicting')
        chatDays.set(date, schedule.sessions.some(session => session.scheduled_date === date))
      }
    }
  }
  const activePlans = new Map<string, Plan[]>()
  for (const instant of days) {
    const date = dateKey(instant)
    const byProgram = new Map<string, Plan>()
    for (const plan of plans) {
      if (!plan || plan.effectiveFrom > date) continue
      const previous = byProgram.get(plan.programId)
      if (!previous || plan.acceptedAt > previous.acceptedAt) byProgram.set(plan.programId, plan)
      else if (plan.acceptedAt === previous.acceptedAt) return unavailable('accepted_plan_timeline_conflicting')
    }
    activePlans.set(date, [...byProgram.values()].filter(plan => plan.windowEnd === null || plan.windowEnd >= date))
  }
  const selected = [...new Map([...activePlans.values()].flat().map(plan => [plan.id, plan])).values()]
  const planIds = selected.map(plan => plan.id)
  const [slotRows, manifests] = planIds.length ? await Promise.all([
    ownedRows(database.from('coach_effective_prescribed_sessions')
      .select('id,user_id,program_id,plan_version_id,execution_plan_version_id,scheduled_date,session_index,prescription,status,completed_workout_id,completion_contract_version,has_reports,updated_at',
        { count: 'exact' })
      .eq('user_id', userId).in('plan_version_id', planIds).order('plan_version_id', { ascending: true })
      .order('session_index', { ascending: true }).order('id', { ascending: true }).limit(SLOT_LIMIT), userId),
    ownedRows(database.from('training_plan_versions').select('id,user_id,intent', { count: 'exact' })
      .eq('user_id', userId).in('id', planIds).order('id', { ascending: true }).limit(PLAN_LIMIT), userId),
  ]) : [[], []]
  if (!slotRows || !manifests || slotRows.some(row => !planIds.includes(String(row.plan_version_id)))
    || manifests.length !== planIds.length || new Set(manifests.map(row => row.id)).size !== planIds.length
    || manifests.some(row => !planIds.includes(row.id))) return unavailable('accepted_schedule_unavailable')

  const gaps = new Set<string>()
  const baselineLinks = new Set<boolean | null>()
  const schedules = new Map(selected.map(plan => {
    const rows = readSlots(plan, slotRows.filter(row => row.plan_version_id === plan.id), manifests.find(row => row.id === plan.id), cutoff)
    if (!rows) gaps.add('accepted_schedule_incomplete')
    if (rows?.slots.some(row => row.date === null)) gaps.add('accepted_sessions_without_dates')
    return [plan.id, rows]
  }))
  const slotDays = new Map<string, Slot[]>()
  const coveredDays = new Set<string>()
  for (const [date, versions] of activePlans) {
    const applicable = versions.filter(plan => plan.windowStart !== null || schedules.get(plan.id)?.slots.some(row => row.date === date))
    if (applicable.length > 1) {
      gaps.add('overlapping_accepted_programs')
      continue
    }
    if (!applicable.length) {
      if (chatDays.has(date)) {
        coveredDays.add(date)
        baselineLinks.add(null)
      }
      continue
    }
    chatDays.delete(date) // A later native plan owns its overlapping dates.
    const schedule = schedules.get(applicable[0].id)
    if (!schedule) continue
    if (date <= observedThroughDate) baselineLinks.add(schedule.baselineLinked)
    coveredDays.add(date)
    slotDays.set(date, schedule.slots.filter(row => row.date === date))
  }
  if (gaps.size && ![...coveredDays].some(date => date <= observedThroughDate)) {
    return { status: 'partial', baselineLink: 'unknown', totals: null, followThrough: null, reviewedSets: null, weeks: [], gaps: [...gaps] }
  }

  const workoutIds = [...new Set([...slotDays].filter(([date]) => date <= observedThroughDate).flatMap(([, slots]) =>
    slots.flatMap(slot => !slot.changedAfterRead && slot.state === 'completed' && slot.workoutId ? [slot.workoutId] : [])))]
  const workoutRows = workoutIds.length ? await ownedRows(database.from('workouts')
    .select('id,user_id,workout_date,execution_status,created_at,updated_at', { count: 'exact' })
    .eq('user_id', userId).in('id', workoutIds).order('id', { ascending: true }).limit(SLOT_LIMIT), userId) : []
  const workouts = new Map(workoutRows?.filter(row => workoutIds.includes(row.id)).map(row => [row.id, row]))
  if (!workoutRows || workoutRows.length !== workouts.size) {
    workouts.clear()
    gaps.add('linked_workout_read_unavailable')
  }
  const usedWorkouts = new Set<string>()
  const linked: Slot[] = []
  const totals = counts()
  const weeks: WeekCounts[] = []
  for (const instant of days) {
    const date = dateKey(instant)
    const weekday = new Date(instant).getUTCDay()
    let week = weeks.at(-1)
    if (!week || weekday === 1) {
      week = { startsOn: date, endsOn: date, ...counts() }
      weeks.push(week)
    }
    week.endsOn = date
    const add = (key: keyof Counts) => {
      totals[key]++
      week[key]++
    }
    if (date <= observedThroughDate) {
      if (coveredDays.has(date)) add('acceptedPlanDays')
      else add('observedDaysWithoutVerifiedSchedule')
    }
    // Chat plans guide Today. Only independently linked execution sessions
    // belong in the reviewed-workout completion denominator.
    if (chatDays.get(date)) add(date <= observedThroughDate ? 'chatSessionsThroughDate' : 'upcoming')
    for (const slot of slotDays.get(date) ?? []) {
      if (date > observedThroughDate) {
        add('upcoming')
        continue
      }
      add('scheduledThroughDate')
      // Legacy versions have dated prescribed rows but no exact weekly manifest.
      if (slot.legacySchedule) add('savedLegacySessionsThroughDate')
      if (slot.changedAfterRead) {
        add('unverifiedCompletion')
        gaps.add('session_changed_during_review')
      } else if (slot.state === 'skipped') add('skipped')
      else if (slot.state === 'planned') {
        if (date === today) add('openToday')
        else if (slot.hasReports) add('unfinalizedEvidence')
        else add('noLinkedRecord')
      } else {
        const workout = slot.workoutId ? workouts.get(slot.workoutId) : undefined
        const workoutDate = workout?.workout_date
        if (!workout || workout.execution_status !== 'completed' || typeof workoutDate !== 'string'
          || !Number.isFinite(Date.parse(workoutDate)) || dateKey(Date.parse(workoutDate)) !== workoutDate
          || usedWorkouts.has(workout.id) || timestampAfterRead(workout.created_at, cutoff)
          || timestampAfterRead(workout.updated_at, cutoff)) {
          add('unverifiedCompletion')
          gaps.add('linked_completion_unverified')
          continue
        }
        usedWorkouts.add(workout.id)
        if (today && workoutDate > today) add('completedAfterObservationDate')
        else if (workoutDate < startDate || workoutDate > endDate) add('completedOutsideMonth')
        else if (workoutDate > observedThroughDate) add('completedAfterObservationDate')
        else {
          add('completedLinked')
          linked.push(slot)
          if (workoutDate > date) add('completedLate')
          if (slot.carriedExecution) add('completedCarriedForward')
        }
      }
    }
  }
  const status = gaps.size ? 'partial' : coveredDays.size ? 'available' : 'no_accepted_plan'
  const sessionsDueForReview = totals.scheduledThroughDate - totals.openToday
  return {
    status,
    totals,
    baselineLink: baselineLinks.has(true) ? 'referenced'
      : status === 'available' && baselineLinks.has(false) && !baselineLinks.has(null) ? 'none_in_verified_schedule' : 'unknown',
    reviewedSets: await compareReviewedSets(database, userId, linked, cutoff),
    followThrough: {
      linkedCompletions: totals.completedLinked,
      sessionsDueForReview,
      recordedCompletionRatio: status === 'available' && sessionsDueForReview > 0
        ? totals.completedLinked / sessionsDueForReview : null,
    },
    weeks,
    gaps: [...gaps],
  }
}
