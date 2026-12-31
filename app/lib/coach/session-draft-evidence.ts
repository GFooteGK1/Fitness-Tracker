import { readOwnedMealTotals } from '../owned-nutrition-read'
import { formatUTCAsLocalDateWithOffset, localDateToUTCNextStart, localDateToUTCStart } from '../timezone-utils'
import { CoachingContextError, contextObject } from './coaching-context'
import { createOwnedSessionDraftContextReader, type AuthorizeContextRequest, type ContextToolPolicy } from './coaching-context-tool'
import { COACHING_REFERENCE_MAX_DOMAINS, readCoachingReference, type COACHING_REFERENCE_DOMAINS } from './external-coaching-reference'
import { validatePlanningIntent } from './planning-intent'
import type { CoachProgramDomainId } from './types'
import { createWorkoutTodayReader } from './workout-today-app'

const historyDays = 28
const dayMilliseconds = 86_400_000
const maximumMovementsPerWorkout = 16

type Context = Awaited<ReturnType<ReturnType<typeof createOwnedSessionDraftContextReader>>>
type WorkoutToday = Awaited<ReturnType<ReturnType<typeof createWorkoutTodayReader>>>
type Work = NonNullable<Context['performedWork']>
type WorkRecord = Work['records'][number]
type ReferenceDomain = typeof COACHING_REFERENCE_DOMAINS[number]

const domainSections: Record<CoachProgramDomainId, ReferenceDomain> = {
  strength: 'strength', hypertrophy: 'strength', power_explosiveness: 'power',
  speed_agility: 'power', aerobic: 'conditioning', resilience: 'recovery',
}

function shiftCalendarDate(date: string, days: number) {
  return formatUTCAsLocalDateWithOffset(new Date(Date.parse(localDateToUTCStart(date, 0)) + days * dayMilliseconds).toISOString(), 0)
}

function currentGoals(requirements: Context['requirements']) {
  const saved = requirements.training_intent
  const intent = saved.status === 'current' ? validatePlanningIntent(saved.value) : null
  if (intent?.ok) {
    const { outcomes, priorityOrder } = intent.value
    const order = priorityOrder ?? []
    return outcomes.filter(({ goal }) => goal.status === 'active').map((outcome) => ({
      id: outcome.goal.id, statement: outcome.goal.statement, domain: outcome.domain, priority: outcome.goal.priority,
      rank: order.includes(outcome.goal.id) ? order.indexOf(outcome.goal.id) + 1 : null,
      target: outcome.goal.target, targetDate: outcome.goal.targetDate, binding: outcome.binding,
      measurement: outcome.measurement, baseline: outcome.baseline, capability: outcome.capability,
      source: { id: saved.source?.id ?? null, version: saved.source?.version ?? null },
    })).sort((left, right) => (left.rank ?? Number.MAX_SAFE_INTEGER) - (right.rank ?? Number.MAX_SAFE_INTEGER)
      || Number(right.priority === 'primary') - Number(left.priority === 'primary')
      || left.id.localeCompare(right.id))
  }
  const primary = requirements.primary_goal
  const statement = contextObject(primary.value) ? primary.value.statement ?? primary.value.goal : null
  return primary.status === 'current' && typeof statement === 'string' && statement.trim() ? [{
    id: 'primary_goal', statement: statement.trim().slice(0, 500), domain: null, priority: 'primary' as const, rank: 1,
    target: null, targetDate: null, binding: null, measurement: null, baseline: null, capability: null,
    source: { id: primary.source?.id ?? null, version: primary.source?.version ?? null },
  }] : []
}

function workoutMovement(record: WorkRecord) {
  const native = 'sessionEffort' in record ? record : null
  const segmented = 'recordedEvent' in record ? record : null
  return {
    sourcePath: record.sourcePath, name: record.recordedName?.trim().slice(0, 160) || null,
    movementId: record.movementId, role: record.role, basis: record.basis, origin: record.origin,
    reviewState: record.reviewState, completionState: record.completionState, quantities: record.quantities,
    loadUnit: native?.quantities.loadUnit ?? segmented?.loadUnit ?? null,
    effort: native?.effort ?? null, protocol: native?.protocol ?? null,
    distance: native?.setEvidence?.distanceMetres ?? segmented?.recordedEvent.performed.distance ?? null,
    duration: native?.setEvidence?.durationSeconds ?? segmented?.recordedEvent.performed.duration ?? null,
  }
}

function confirmedObservation(state: string) {
  return state === 'athlete_confirmed' || state === 'corrected'
}

function draftSessionEffort(record: Extract<WorkRecord, { sessionEffort: unknown }>, today: WorkoutToday) {
  const effort = record.sessionEffort
  const source = today.workoutEvidence
  // A later explicit workout correction supersedes the original completion feedback.
  if (effort.sourcePath !== 'completionRequest.feedback.sessionRpe' || !source?.revision
    || source.workoutId !== record.workoutId || source.revision !== record.revision
    || today.lastWorkout.date !== record.date || source.rpeReviewState !== 'corrected') return effort
  const value = source.sessionRpe
  return { ...effort, sourcePath: 'rpe', value, recordedValue: value,
    status: value === null ? 'unknown' as const : 'recorded' as const,
    origin: source.rpeOrigin, reviewState: source.rpeReviewState }
}

function projectHistory(work: Work, today: WorkoutToday) {
  type Workout = {
    id: string; date: string; revision: number | null; sessionEffort: Extract<WorkRecord, { sessionEffort: unknown }>['sessionEffort'] | null;
    movements: ReturnType<typeof workoutMovement>[];
  }
  const byId = new Map<string, Workout>()
  const encounteredWorkoutIds = new Set<string>()
  let dropped = 0
  for (const record of work.records) {
    if (!record.workoutId || record.date < work.window.startsOn || record.date > work.window.endsOn) {
      dropped++
      continue
    }
    encounteredWorkoutIds.add(record.workoutId)
    if (record.completionState === 'explicitly_not_completed') continue
    if (record.completionState === 'uncertain' || (!record.movementId && !record.recordedName?.trim())) {
      dropped++
      continue
    }
    const entry = byId.get(record.workoutId) ?? { id: record.workoutId, date: record.date, revision: record.revision,
      sessionEffort: null, movements: [] }
    if (entry.date !== record.date || entry.revision !== record.revision || entry.movements.length >= maximumMovementsPerWorkout) {
      dropped++
      continue
    }
    if ('sessionEffort' in record && !entry.sessionEffort) {
      const effort = draftSessionEffort(record, today)
      if (effort.value !== null) entry.sessionEffort = effort
    }
    entry.movements.push(workoutMovement(record))
    byId.set(record.workoutId, entry)
  }
  const workouts = [...byId.values()].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
  const workoutWithoutUsableDetails = [...encounteredWorkoutIds].some(id => !byId.has(id))
  const weeks = Array.from({ length: 4 }, (_, index) => {
    const startsOn = shiftCalendarDate(work.window.startsOn, index * 7)
    const endsOn = shiftCalendarDate(startsOn, 6)
    const workoutIds = workouts.filter(workout => workout.date >= startsOn && workout.date <= endsOn).map(workout => workout.id)
    return { startsOn, endsOn, workoutIds, loggedWorkoutCount: workoutIds.length }
  })
  const historyCoverage = {
    complete: work.coverage.complete && dropped === 0 && !workoutWithoutUsableDetails,
    retrievalComplete: work.coverage.retrievalComplete,
    athleteCoverage: 'unknown' as const,
    gaps: [...new Set([...work.coverage.missing, ...work.coverage.issues.map(issue => issue.reason),
      ...work.coverage.omitted.map(omission => omission.reason), ...(dropped ? ['draft_workout_projection_incomplete'] : []),
      ...(workoutWithoutUsableDetails ? ['draft_workout_details_unavailable'] : [])])].sort(),
  }
  return { workouts, weeks, historyCoverage }
}

function postSessionFor(work: Work, history: ReturnType<typeof projectHistory>, today: WorkoutToday) {
  const { lastWorkout, workoutEvidence: source } = today
  const date = lastWorkout.date
  if (!source?.revision || !date || date >= work.window.endsOn
    || date < shiftCalendarDate(work.window.endsOn, -2) || history.workouts.at(-1)?.date !== date
    || lastWorkout.timing === 'same_day_order_unknown') return null

  const workout = history.workouts.find(item => item.id === source.workoutId)
  if (!workout || workout.date !== date || workout.revision !== source.revision) return null
  const confirmedWork = workout.movements.some(movement => movement.role === 'working'
    && confirmedObservation(movement.reviewState))
  const record = work.records.find(item => item.workoutId === workout.id && 'sessionEffort' in item)
  if (!record || !('sessionEffort' in record) || record.revision !== source.revision || record.date !== date) return null
  const effort = draftSessionEffort(record, today)
  const reviewedCompletion = effort.sourcePath === 'completionRequest.feedback.sessionRpe'
  const sessionRpe = effort.value
  if (effort.status === 'invalid'
    || (source.sessionRpe !== sessionRpe && !(reviewedCompletion && source.sessionRpe === null))) return null

  const observation = { workoutId: workout.id, revision: source.revision, sessionRpe }
  if (sessionRpe === null) {
    if (!confirmedWork || lastWorkout.status !== 'available' || !history.historyCoverage.complete) return null
    return { ...observation,
      question: `On a scale of 1 to 10, how hard was your ${date} session overall?`,
      guidance: 'Use the answer with today’s check-in to decide whether to follow the planned dose or propose an adjustment. Leave unanswered effort unknown.',
    }
  }

  if (!reviewedCompletion && !confirmedObservation(effort.reviewState) && !confirmedObservation(source.rpeReviewState)) {
    // Older confirmed workouts can lack separate field provenance for an existing rating.
    if (!confirmedWork || effort.origin !== 'legacy_unknown' || source.rpeOrigin !== 'legacy_unknown') return null
    return { ...observation, question: null,
      guidance: `Session RPE ${sessionRpe}/10 is recorded without separate effort confirmation. Do not change the planned dose or infer readiness from it. Use today’s check-in.`,
    }
  }

  // Effort changes what the coach should examine. It never prescribes a load change.
  const focus = sessionRpe >= 8
    ? 'Check fatigue and recovery against today’s check-in before considering a lighter dose.'
    : 'Check whether today’s check-in supports the usual planned dose. Do not increase load from effort alone.'
  const correction = effort.reviewState === 'corrected' || source.rpeReviewState === 'corrected'
    ? `The corrected effort (session RPE ${sessionRpe}/10) supersedes the earlier value.`
    : `Use session RPE ${sessionRpe}/10. A corrected effort supersedes the earlier value.`
  return { ...observation, question: null,
    guidance: `${correction} ${focus} Explain any change from the previous recommendation. Preserve the accepted plan.`,
  }
}

function playbookFor(context: Context, goals: ReturnType<typeof currentGoals>) {
  const pointer = context.coachingReference
  if (pointer.status !== 'available') return null
  const subjects = new Set<ReferenceDomain>()
  for (const goal of goals) {
    if (goal.domain) subjects.add(domainSections[goal.domain])
  }
  for (const general of ['assessment', 'recovery'] as const) {
    if (subjects.size < COACHING_REFERENCE_MAX_DOMAINS) subjects.add(general)
  }
  const reference = readCoachingReference({ version: pointer.version, domains: [...subjects] })
  return reference.contentHash === pointer.contentHash ? reference : null
}

const reviewRequired = (message = 'Review your saved plan before drafting a session.') => ({ status: 'review_required' as const, message })
const unavailable = (message: string) => ({ status: 'unavailable' as const, message })
const needsInput = (message: string) => ({ status: 'needs_input' as const, message })

export function projectSessionDraftRequirement(item: Context['requirements']['training_constraints']) {
  return { status: item.status, value: item.value, source: item.source ? { id: item.source.id, version: item.source.version } : null }
}

function currentRequirements(requirements: Context['requirements']) {
  const keys = ['training_schedule', 'available_equipment', 'training_constraints', 'exercise_preferences'] as const
  return Object.fromEntries(keys.map(key => [key, projectSessionDraftRequirement(requirements[key])]))
}

function dayScheduleFor(date: string, programming: Context['acceptedProgramming']) {
  for (const status of ['planned', 'completed', 'skipped'] as const) {
    if (programming?.todaySessions.some(session => session.status === status)) return status
  }
  const window = programming?.scheduleWindow
  return window && date >= window.startsOn && date <= window.endsOn ? 'scheduled_rest' as const : 'unscheduled' as const
}

function draftRecovery(metric: Context['recoveryMetric']) {
  const { status, storedDate, sourceDateBasis, dateMeaning, usableAsCurrent } = metric
  const record: unknown = metric.record
  const score = contextObject(record) ? record.recovery_score : null
  return {
    status, storedDate, sourceDateBasis, dateMeaning, usableAsCurrent, advisoryOnly: true as const,
    ...(usableAsCurrent ? { currentForLocalDate: metric.currentForLocalDate, freshness: metric.freshness,
      providerUpdatedAt: metric.providerUpdatedAt } : {}),
    athleteCoverage: metric.source.athleteCoverage,
    recoveryScore: ['current', 'stale', 'sync_ineligible', 'timing_unverified'].includes(status)
      && typeof score === 'number' && Number.isFinite(score) && score >= 0 && score <= 100 ? score : null,
  }
}

function buildEvidence(context: Context, assessment: Extract<Context['dailyCheckIn'], { status: 'saved' }>,
  work: Work, history: ReturnType<typeof projectHistory>, goals: ReturnType<typeof currentGoals>,
  playbook: NonNullable<ReturnType<typeof playbookFor>>, today: WorkoutToday, planId: string | null,
  meals: Awaited<ReturnType<typeof readOwnedMealTotals>> | null) {
  const acceptedSessions = context.acceptedProgramming?.todaySessions.map(({ id, status, prescription }) => ({ id, status, prescription }))
    .sort((left, right) => String(left.id).localeCompare(String(right.id))) ?? []
  const alreadyTrainedToday = today.lastWorkout.date === context.localDate || acceptedSessions.some(session => session.status === 'completed')
    || history.workouts.some(workout => workout.date === context.localDate)
  const daySchedule = dayScheduleFor(context.localDate, context.acceptedProgramming)
  const restDay = context.acceptedProgramming?.scheduleWindow?.restDays?.find(day => day.date === context.localDate)
  return {
    date: context.localDate, window: work.window, goals, ...history, playbook,
    checkIn: assessment.checkIn, checkInScale: assessment.scale,
    whoopRecovery: draftRecovery(context.recoveryMetric),
    ...(meals ? { nutrition: {
      date: context.localDate, status: meals.status, mealCount: meals.count, intakeCoverage: 'unknown' as const,
      loggedTotals: meals.status === 'available' || meals.status === 'partial' ? meals.totals : null,
    } } : {}),
    requirements: currentRequirements(context.requirements), alreadyTrainedToday,
    todayWorkStatus: alreadyTrainedToday ? 'recorded' as const : today.lastWorkout.status === 'unavailable' ? 'unknown' as const : 'no_records' as const,
    daySchedule, hasPlannedSession: daySchedule === 'planned',
    postSession: daySchedule === 'planned' && !alreadyTrainedToday && !restDay
      ? postSessionFor(work, history, today) : null,
    acceptedSession: { planId, sessions: acceptedSessions, ...(restDay ? { restDay } : {}) },
  }
}

export type SessionDraftEvidence = ReturnType<typeof buildEvidence>
export type DraftEvidenceResult = { status: 'ready'; evidence: SessionDraftEvidence; checkInRevision?: string }
  | { status: 'needs_input' | 'review_required' | 'unavailable'; message: string }

/** Use the existing authenticated reader and current plan safety boundary. Reads only. */
export function createSessionDraftEvidenceReader(authorize: AuthorizeContextRequest, policy: ContextToolPolicy,
  { nutritionEnabled = false }: { nutritionEnabled?: boolean } = {}) {
  return async (tzOffset: number): Promise<DraftEvidenceResult> => {
    const authorized = await authorize()
    const bound = async () => authorized
    const context = await createOwnedSessionDraftContextReader(bound, policy)({ tzOffset, days: historyDays })
    const { dailyCheckIn, performedWork: work } = context
    if (dailyCheckIn.status === 'unavailable') return unavailable('Today’s saved check-in could not be verified. Try again.')
    if (dailyCheckIn.status !== 'saved') return needsInput('Can you save today’s check-in before drafting a session?')
    if (!context.acceptedProgramming && !context.gaps.includes('accepted_plan_missing')) {
      return unavailable('Your accepted plan could not be verified. Try again before drafting a session.')
    }
    const plan: unknown = context.acceptedProgramming?.plan
    const planId = contextObject(plan) ? plan.id : null
    const [today, meals] = await Promise.all([
      createWorkoutTodayReader(bound, policy)(context),
      nutritionEnabled ? readOwnedMealTotals(authorized.db, authorized.principal.subject, {
        startUtc: localDateToUTCStart(context.localDate, tzOffset),
        endUtcExclusive: localDateToUTCNextStart(context.localDate, tzOffset),
        // The offset bounds select one local day. The helper's zone only affects its unused loggedDays count.
        timezone: 'UTC',
      }) : null,
    ])
    const safety = today.safety
    if (formatUTCAsLocalDateWithOffset(new Date().toISOString(), tzOffset) !== context.localDate) {
      throw new CoachingContextError(409, 'The local date changed. Save the current check-in before drafting.')
    }
    if (safety.status === 'unavailable') {
      return unavailable('Training safety could not be verified. Try again before drafting a session.')
    }
    if (safety.status === 'hold') return safety.reason === 'concerning_feedback'
      ? reviewRequired('Review the concerning pain in your saved session feedback before drafting a session.')
      : reviewRequired()
    if (['unavailable', 'truncated', 'invalid'].includes(context.requirements.training_intent.status)) {
      return unavailable('Your current training goals could not be verified. Try again before drafting a session.')
    }
    if (context.requirements.training_intent.status === 'needs_review') {
      return needsInput('Can you review and confirm your current training goals in SociusFit before trying again?')
    }
    const constraintStatus = context.requirements.training_constraints.status
    if (['unavailable', 'truncated', 'invalid'].includes(constraintStatus)) {
      return unavailable('Your saved training restrictions could not be verified. Try again before drafting a session.')
    }
    if (constraintStatus === 'needs_review') {
      return reviewRequired('Review and confirm your saved training restrictions in SociusFit before drafting a session.')
    }
    const goals = currentGoals(context.requirements)
    if (!goals.length) return needsInput('Can you confirm and save the training goal for today’s draft in SociusFit before trying again?')
    const playbook = playbookFor(context, goals)
    if (!playbook) return unavailable('The reviewed coaching playbook could not be verified. Try again.')
    if (!work || work.status === 'unavailable' || work.window.endsOn !== context.localDate
      || work.window.startsOn !== shiftCalendarDate(context.localDate, 1 - historyDays)) {
      return unavailable('The four-week training history could not be verified. Try again.')
    }
    const history = projectHistory(work, today)
    if (!history.workouts.length) return needsInput('Can you use SociusFit to log your completed sessions from the past four weeks before trying again?')
    return { status: 'ready', checkInRevision: dailyCheckIn.revision, evidence: buildEvidence(context, dailyCheckIn, work, history, goals, playbook,
      today, typeof planId === 'string' ? planId : null, meals) }
  }
}
