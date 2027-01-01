import { createHash } from 'node:crypto'
import { formatUTCAsLocalDateWithOffset, isValidTimezoneOffset, localDateToUTCStart } from '../timezone-utils'
import { COACHING_CONTEXT_MAX_CHARACTERS, CoachingContextError, contextObject, type ContextRow } from './coaching-context'
import type { readTodayContext } from './coaching-context-server'
import { assertVerifiedContextPrincipal, type AuthorizeContextRequest, type ContextToolPolicy } from './coaching-context-tool'
import type { DailyDecision, readDailySessionDraft } from './daily-session-draft'
import {
  dailyCheckInSchema, legacyDailyCheckInSchema, parseDailyCheckIn, parseLegacyDailyCheckIn,
  saveDailyCheckIn, toLegacyDailyCheckIn,
} from './daily-check-in'
import { projectTodayRecovery, type createOwnedTodayRecoveryReader, type createOwnedWorkoutRecoveryReader } from './recovery-today-app'
import { projectSessionDraftRequirement } from './session-draft-evidence'
import { readStoredSessionDraft, sessionDraftSafetyBinding, sessionSaveKind } from './session-draft-tools'
import { stableStringify } from './rolling-weekly-contracts'
import { sociusTodayHtml } from './today-app-ui'
import { projectScheduledSession } from './today-workout-recommendation'
import { trainingRecordsOrigin } from './training-progress-app-ui'
import type { createWorkoutTodayReader } from './workout-today-app'

export const legacySociusTodayResourceUris: readonly string[] = [
  'ui://socius/today.html',
  'ui://socius/today-v2.html',
  'ui://socius/today-v4.html',
  'ui://socius/today-v5.html',
  'ui://socius/today-v6.html',
  'ui://socius/today-v7.html',
  'ui://socius/today-v8.html',
  'ui://socius/today-v9.html',
  'ui://socius/today-v10.html',
  'ui://socius/today-v11.html',
  'ui://socius/today-v12.html',
  'ui://socius/today-v13.html',
  'ui://socius/today-v14.html',
  'ui://socius/today-v15.html',
  'ui://socius/today-v16.html',
  'ui://socius/today-v17.html',
  'ui://socius/today-v18.html',
  'ui://socius/today-v19.html',
  'ui://socius/today-v20.html',
  'ui://socius/today-v21.html',
  'ui://socius/today-v22.html',
  'ui://socius/today-v23.html',
  'ui://socius/today-v24.html',
  'ui://socius/today-v25.html',
  'ui://socius/today-v26.html',
  'ui://socius/today-v27.html',
  'ui://socius/today-v28.html',
  'ui://socius/today-v29.html',
  'ui://socius/today-v30.html',
]

export const sociusTodayResource = {
  // ChatGPT caches by URI. v31 shows the owner's daily notes.
  uri: 'ui://socius/today-v31.html',
  name: 'SociusFit Today',
  mimeType: 'text/html;profile=mcp-app',
} as const

const todayIcons = [
  { theme: 'light', stroke: '#476311' },
  { theme: 'dark', stroke: '#D5F598' },
].map(({ theme, stroke }) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="none"
    stroke="${stroke}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
    <rect x="4" y="5.5" width="3" height="9" rx="1"/>
    <rect x="13" y="5.5" width="3" height="9" rx="1"/>
    <path d="M7 10h6M4 10H2m0-2v4m14-2h2m0-2v4"/>
  </svg>`
  return { src: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`, mimeType: 'image/svg+xml', sizes: ['any'], theme }
})

export const sociusTodayTool = {
  name: 'open_socius_today',
  title: 'SociusFit',
  description: 'Open the private SociusFit Today dashboard for today’s accepted schedule, morning check-in, session draft and recovery.',
  icons: todayIcons,
  inputSchema: {
    type: 'object',
    properties: {
      tzOffset: { type: 'integer', minimum: -720, maximum: 840 },
      sessionDraftOnly: { type: 'boolean', const: true, description: 'Refresh only the saved session draft for the same local date.' },
      whoopOnly: { type: 'boolean', const: true, description: 'Refresh only the saved WHOOP readings for the current local date.' },
    },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  _meta: {
    ui: { resourceUri: sociusTodayResource.uri, visibility: ['app'] },
    'openai/ui': { entrypoints: [{ type: 'global' }, { type: 'thread' }] },
  },
} as const

// ChatGPT's Open plugin destination for the private SociusFit installation.
// Dots can receive the tool result without displaying the widget inline.
export const todayDashboardUrl = 'https://chatgpt.com/mcp-app/asdk_app_6ad54593c0d08191a17777b34a115172/' + sociusTodayTool.name

export const showSociusTodayTool = {
  name: 'show_socius_today',
  title: 'Show the full SociusFit Today dashboard',
  description: 'Use for “show me today” or “open my SociusFit dashboard”. Call with no arguments. Include the returned clickable Open Today link in your reply even if the widget is unavailable. The widget loads training, notes, check-in and recovery for the local day. This never saves or starts a check-in.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
  _meta: { ui: { resourceUri: sociusTodayResource.uri, visibility: ['model'] } },
} as const

export const startSociusMorningCheckInTool = {
  name: 'start_socius_morning_check_in',
  title: 'Start morning check-in',
  description: 'Start or show today’s morning check-in when the athlete wants to check in. Call with no arguments to offer the form and five questions. In chat or voice, collect only missing ratings. This does not save answers or request a workout.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
  _meta: { ui: { resourceUri: sociusTodayResource.uri, visibility: ['model'] } },
} as const

// Keep the chat launch separate from the app's private, offset-aware hydration.
export const morningCheckInPrompt = {
  async call(input: unknown) {
    if (input !== undefined && (!contextObject(input) || Object.keys(input).length)) {
      throw new CoachingContextError(400, 'Start the morning check-in without arguments. No ratings were saved.')
    }
    const fields = dailyCheckInSchema.required
    const scale = 'Rate each from 1 (worst) to 5 (best). A 5 means very low stress, fatigue and soreness, very good sleep and very high motivation.'
    return {
      content: [{ type: 'text' as const, text: 'How are you feeling this morning? ' + scale
        + ' Use the form or reply in this order — ' + fields.join(', ') + '. Nothing has been saved by this request.' }],
      structuredContent: { fields, scale, saved: false },
    }
  },
}

export const saveSociusTodayCheckInTool = {
  name: 'save_socius_today_check_in',
  title: 'Save Today check-in',
  description: 'Save or replace today’s check-in only at the athlete’s explicit request. Ask for all five ratings from 1 (worst) to 5 (best), so 5 means very low stress, fatigue and soreness. Never infer ratings. Confirm the local date and UTC offset (minutes west positive) if unknown. Relative answers are for cached widgets only. If uncertain, read back before retrying.',
  inputSchema: {
    type: 'object',
    properties: {
      date: { type: 'string', format: 'date' },
      tzOffset: { type: 'integer', minimum: -720, maximum: 840 },
      checkIn: { anyOf: [dailyCheckInSchema, legacyDailyCheckInSchema] },
    },
    required: ['date', 'tzOffset', 'checkIn'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  _meta: { ui: { visibility: ['app', 'model'] } },
} as const

function validOffset(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && isValidTimezoneOffset(value)
}

export function createSaveSociusTodayCheckInTool(authorize: AuthorizeContextRequest, policy: ContextToolPolicy) {
  return {
    async call(input: unknown) {
      if (!contextObject(input) || Object.keys(input).length !== 3
        || typeof input.date !== 'string' || !validOffset(input.tzOffset)) {
        throw new CoachingContextError(400, 'A check-in save requires the local date and timezone offset')
      }
      const checkIn = parseDailyCheckIn(input.checkIn) ?? parseLegacyDailyCheckIn(input.checkIn)
      if (!checkIn) throw new CoachingContextError(400, 'Use five whole-number ratings from 1 to 5.')
      const { principal, db } = await authorize()
      assertVerifiedContextPrincipal(principal, policy)
      const identity = await db.auth.getUser()
      if (identity.error || identity.data.user?.id !== principal.subject) {
        throw new CoachingContextError(401, 'Authenticated subject mismatch')
      }
      const date = formatUTCAsLocalDateWithOffset(new Date().toISOString(), input.tzOffset)
      if (input.date !== date) throw new CoachingContextError(409, 'The local date changed. Reopen Today and try again.')
      const saved = await saveDailyCheckIn(db, principal.subject, date, checkIn).catch(() => {
        throw new CoachingContextError(503, 'Could not confirm the check-in save. Read the saved answers in Today before retrying.')
      })
      return { content: [{ type: 'text' as const, text: `Check-in saved for ${date}.` }], _meta: { savedCheckIn: { date, ...saved } } }
    },
  }
}

export const sociusTodayResourceContents = {
  ...sociusTodayResource,
  text: sociusTodayHtml,
  _meta: {
    ui: { csp: { connectDomains: [], resourceDomains: [] } },
    'openai/widgetCSP': { redirect_domains: [trainingRecordsOrigin] },
    'openai/ui': { availableDisplayModes: ['fullscreen'] },
  },
}

type CoachingContext = Awaited<ReturnType<typeof readTodayContext>>
type WorkoutToday = Awaited<ReturnType<ReturnType<typeof createWorkoutTodayReader>>>
type WorkoutRecovery = Awaited<ReturnType<ReturnType<typeof createOwnedWorkoutRecoveryReader>>>
type ReadSessionDraft = (date: string, revision?: string) => ReturnType<typeof readDailySessionDraft>

async function projectSessionDraft(context: CoachingContext, workout: WorkoutToday, readDraft: ReadSessionDraft, expected?: unknown) {
  const { dailyCheckIn, localDate, requirements } = context
  if (dailyCheckIn.status !== 'saved') return { sessionDraftStatus: dailyCheckIn.status } as const
  const restrictions = requirements.training_constraints
  if (workout.safety.status === 'hold' || restrictions.status === 'needs_review') return { sessionDraftStatus: 'held' } as const
  if (!dailyCheckIn.revision || workout.safety.status === 'unavailable'
    || ['unavailable', 'truncated', 'invalid'].includes(restrictions.status)) return { sessionDraftStatus: 'unavailable' } as const

  const stored = await readDraft(localDate, dailyCheckIn.revision)
  if (stored.status !== 'saved') return { sessionDraftStatus: stored.status } as const
  if (expected !== undefined && stableStringify(stored.draft) !== stableStringify(expected)) return { sessionDraftStatus: 'missing' } as const
  const acceptedPlan: unknown = context.acceptedProgramming?.plan
  const acceptedPlanId = contextObject(acceptedPlan) && typeof acceptedPlan.id === 'string' ? acceptedPlan.id : null
  const safetyBinding = sessionDraftSafetyBinding(projectSessionDraftRequirement(restrictions), acceptedPlanId)
  const projected = readStoredSessionDraft(stored.draft, localDate, safetyBinding)
  return projected.status === 'saved' ? { sessionDraftStatus: projected.status, sessionDraft: projected.draft,
    revision: contextObject(stored.draft) && typeof stored.draft.revision === 'string' ? stored.draft.revision : null,
    sessionSaveKind: sessionSaveKind(stored.draft) } as const
    : { sessionDraftStatus: projected.status } as const
}

// Previously cached widgets expect this field after saving. Give them the
// chat handoff without generating any training guidance.
const legacyCheckInHandoff = {
  title: 'Check-in saved',
  summary: 'In SociusFit chat, ask “Draft today’s session”.',
  reasons: [],
  actions: [],
}

const retiredCheckInPreview = {
  title: 'Open the updated Today view',
  summary: 'Reopen Today to save your five check-in answers. Then ask “Draft today’s session” in SociusFit chat.',
  reasons: [],
  actions: [],
}

function isRetiredPreview(value: unknown) {
  const fields = ['stress', 'fatigue', 'sleep'] as const
  return contextObject(value) && Object.keys(value).length === fields.length
    && fields.every(field => legacyDailyCheckInSchema.properties[field].enum.some(choice => choice === value[field]))
}

function projectWorkoutRecommendation(workout: WorkoutToday) {
  const { workoutRecommendation, safety } = workout
  const warning = safety.status === 'hold' ? {
    title: safety.reason === 'concerning_feedback' ? 'Review the saved pain report' : 'Review before training',
    reason: safety.reason === 'concerning_feedback' ? 'Your saved feedback flags concerning pain.'
      : safety.reason === 'recover' ? 'Your saved coaching decision calls for recovery.'
        : 'Your saved coaching decision calls for a pause.',
  } : safety.status === 'unavailable' ? {
    title: 'Training safety status unavailable',
    reason: 'Try again before choosing today’s training.',
  } : null
  return warning ? { ...workoutRecommendation, ...warning,
    status: 'recommended' as const, source: 'saved_recommendation' as const, reviewBeforeTraining: true } : workoutRecommendation
}

/** A dated slot establishes a scheduled session. Only a certified full week can establish rest. */
export function projectTodaySchedule({ acceptedProgramming, localDate, gaps, completedWorkoutIds }:
  Pick<CoachingContext, 'acceptedProgramming' | 'localDate' | 'gaps' | 'completedWorkoutIds'>) {
  const none = { status: 'none' } as const
  const unavailable = { status: 'unavailable' } as const
  if (!acceptedProgramming) return gaps.includes('accepted_plan_missing') ? none : unavailable
  const { plan, todaySessions, scheduleWindow } = acceptedProgramming
  const program: ContextRow = acceptedProgramming.program
  if (!plan) return unavailable
  const { window_start: start, window_end: end }: ContextRow = plan
  if (typeof start === 'string' && typeof end === 'string' && (localDate < start || localDate > end)) {
    return todaySessions.length || start > end ? unavailable : none
  }
  const programTitle = typeof program.title === 'string' ? program.title.trim().slice(0, 100) : ''
  if (!todaySessions.length) {
    if (scheduleWindow && localDate >= scheduleWindow.startsOn && localDate <= scheduleWindow.endsOn) {
      return { status: 'rest', programTitle } as const
    }
    if (typeof program.end_date === 'string' && program.end_date < localDate
      || typeof program.start_date === 'string' && program.start_date > localDate) return none
    return unavailable
  }
  if (todaySessions.length > 6 || todaySessions.some(row => row.scheduled_date !== localDate)) return unavailable
  const completed = todaySessions.filter(row => row.status === 'completed')
  const links = completed.map(row => row.completed_workout_id)
  if (new Set(links).size !== completed.length
    || links.some(id => typeof id !== 'string' || !completedWorkoutIds.includes(id))) {
    return { status: 'unverified', programTitle } as const
  }
  const status = todaySessions.some(row => row.status === 'planned') ? 'planned' : completed.length ? 'completed' : 'skipped'
  return { status, programTitle } as const
}

function projectCurrentWeek(context: CoachingContext, schedule: ReturnType<typeof projectTodaySchedule>) {
  const { acceptedProgramming, acceptedSessions, localDate, completedWorkoutIds } = context
  const window = acceptedProgramming?.scheduleWindow
  if (schedule.status === 'none') return { status: 'none' } as const
  // Only a full Monday–Sunday schedule verified against the accepted plan establishes rest.
  if (!window || localDate < window.startsOn || localDate > window.endsOn || schedule.status === 'unavailable') {
    return { status: 'unavailable' } as const
  }
  const start = Date.parse(localDateToUTCStart(window.startsOn, 0))
  const days = []
  for (let index = 0; index < 7; index++) {
    const date = formatUTCAsLocalDateWithOffset(new Date(start + index * 86_400_000).toISOString(), 0)
    const row = acceptedSessions.find(session => session.scheduled_date === date)
    if (window.effectiveFrom && date < window.effectiveFrom) {
      days.push({ date, status: 'prior', title: 'Before activation', details: [] } as const)
      continue
    }
    if (!row) {
      const note = window.restDays?.find(day => day.date === date)
      days.push({ date, status: 'rest', ...(note ? { title: note.title, focus: note.guidance } : {}) } as const)
      continue
    }
    const session = projectScheduledSession(row)
    if (!session) return { status: 'unavailable' } as const
    const status = session.status === 'completed'
      && (typeof row.completed_workout_id !== 'string' || !completedWorkoutIds.includes(row.completed_workout_id))
      ? 'unverified' : session.status
    days.push({ date, ...session, status } as const)
  }
  return { status: 'accepted', ...window, days } as const
}

function projectToday(context: CoachingContext, workout: WorkoutToday, pairedRecovery: WorkoutRecovery) {
  const { lastWorkout, workoutEvidence } = workout
  // Match foreground comparisons to the displayed revision without exposing its workout ID.
  const workoutRecoveryKey = workoutEvidence && workoutEvidence.revision !== null
    ? createHash('sha256').update(`${workoutEvidence.workoutId}:${workoutEvidence.revision}`).digest('base64url')
    : null
  const schedule = projectTodaySchedule(context)
  const review = projectWorkoutRecommendation(workout)
  const sessions = schedule.status === 'unverified'
    ? review.sessions.map(row => row.status === 'completed' ? { ...row, status: 'unverified' as const } : row)
    : ['planned', 'completed', 'skipped'].includes(schedule.status) ? review.sessions : []
  const workoutRecommendation = !review.reviewBeforeTraining && ['unverified', 'unavailable'].includes(schedule.status)
    ? { ...review, status: 'unavailable' as const, title: 'Schedule or completion unavailable', sessions }
    : { ...review, sessions }
  return {
    date: context.localDate,
    readAt: context.readCompletedAt,
    schedule,
    ...(context.upcomingWeek ? { upcomingWeek: context.upcomingWeek } : {}),
    currentWeek: projectCurrentWeek(context, schedule),
    workoutRecommendation,
    lastWorkout,
    workoutRecoveryKey,
    // Keep the prior payload keys usable while the host refreshes the installed resource.
    sessionStatus: schedule.status === 'unavailable' ? 'unavailable' : sessions.length ? 'scheduled' : 'none',
    sessions,
    recentStatus: lastWorkout.status,
    recentWork: lastWorkout.movements.map(record => ({ ...record, date: lastWorkout.date })),
    recovery: projectTodayRecovery(context.recovery, context.timezoneOffset, workoutEvidence, pairedRecovery),
  }
}

export function createSociusTodayTool(
  readContext: (input: { tzOffset: number; days: number }) => Promise<CoachingContext>,
  options: {
    activityEnabled: boolean
    nutritionEnabled: boolean
    checkInEnabled: boolean
    sessionDraftSavingEnabled: boolean
    readWorkout: ReturnType<typeof createWorkoutTodayReader>
    readWorkoutRecovery: ReturnType<typeof createOwnedWorkoutRecoveryReader>
    readTodayRecovery: ReturnType<typeof createOwnedTodayRecoveryReader>
    readSessionDraft: ReadSessionDraft
    readNotes?: (date: string) => Promise<{ notes: string[]; more: boolean }>
    readDecision?: (date: string, revision: string) => Promise<DailyDecision>
  },
) {
  async function readTodaySnapshot(tzOffset: number, expected?: unknown) {
    const context = await readContext({ tzOffset, days: 7 })
    const workout = await options.readWorkout(context)
    const projected = await projectSessionDraft(context, workout, options.readSessionDraft, expected)
    if (projected.sessionDraftStatus !== 'saved') return { context, workout, session: projected }
    const { revision, ...session } = projected
    const decision = revision && options.readDecision && expected === undefined
      ? await options.readDecision(context.localDate, revision) : undefined
    return { context, workout, session: { ...session, ...(decision ? { sessionDecision: decision } : {}) } }
  }

  return {
    async confirmSessionDraft(tzOffset: number, date: string, revision: string, expected: unknown) {
      const { context, session } = await readTodaySnapshot(tzOffset, expected)
      return context.localDate === date
        && context.dailyCheckIn.status === 'saved' && context.dailyCheckIn.revision === revision
        && session.sessionDraftStatus === 'saved'
        && formatUTCAsLocalDateWithOffset(new Date().toISOString(), tzOffset) === date
    },
    async call(input: unknown) {
      if (!contextObject(input) || Object.keys(input).some(key => !['tzOffset', 'checkIn', 'sessionDraftOnly', 'whoopOnly'].includes(key))) {
        throw new CoachingContextError(400, 'Reopen Today to view your saved check-in.')
      }
      // Cached pre-save widgets can still send their old three-field preview.
      // Return only an update notice, and never interpret or save those answers.
      const cachedPreview = 'checkIn' in input
      const draftOnly = 'sessionDraftOnly' in input
      const whoopOnly = 'whoopOnly' in input
      if (whoopOnly && (cachedPreview || draftOnly || input.whoopOnly !== true || !('tzOffset' in input))) {
        throw new CoachingContextError(400, 'Refresh saved WHOOP readings with your current timezone offset.')
      }
      if (draftOnly && (cachedPreview || input.sessionDraftOnly !== true || !('tzOffset' in input))) {
        throw new CoachingContextError(400, 'Refresh the saved Today draft with your current timezone offset.')
      }
      if (cachedPreview && (!('tzOffset' in input) || !isRetiredPreview(input.checkIn))) {
        throw new CoachingContextError(400, 'Reopen Today to view your saved check-in.')
      }
      const content = [{ type: 'text' as const, text: 'SociusFit Today opened.' }]
      // The host opens the global entry point with {}. The app requests data
      // after it can supply the athlete's local offset through the same host.
      if (!('tzOffset' in input)) return { content }
      const { tzOffset } = input
      if (!validOffset(tzOffset)) {
        throw new CoachingContextError(400, 'Invalid timezone offset')
      }
      if (whoopOnly) return { content, _meta: { today: await options.readTodayRecovery(tzOffset) } }
      const date = formatUTCAsLocalDateWithOffset(new Date().toISOString(), tzOffset)
      if (draftOnly) {
        const stored = await options.readSessionDraft(date)
        // Most polls precede the model's validation call. Skip the full coaching
        // snapshot until there is a stored draft that could be displayed.
        if (stored.status !== 'saved') return { content, _meta: { today: { date, sessionDraftStatus: stored.status } } }
      }
      const { context, workout, session } = await readTodaySnapshot(tzOffset)
      const assessment = context.dailyCheckIn
      if (draftOnly) {
        const { title, reason, reviewBeforeTraining } = projectWorkoutRecommendation(workout)
        return { content, _meta: { today: { date: context.localDate, assessment,
          workoutRecommendation: { title, reason, reviewBeforeTraining }, ...session } } }
      }
      const pairedRecovery = await options.readWorkoutRecovery(workout.workoutEvidence)
      const today = projectToday(context, workout, pairedRecovery)
      const review = today.workoutRecommendation
      const handoff = cachedPreview || assessment.status === 'saved' ? (
        review.reviewBeforeTraining
          ? { title: review.title, summary: review.reason ?? 'Check the training safety status before drafting.', actions: [], reasons: [] }
          : cachedPreview ? retiredCheckInPreview : legacyCheckInHandoff
      ) : null
      const checkIn = assessment.status === 'saved' ? { status: 'saved' as const,
        checkIn: assessment.scale === '1-to-5' ? toLegacyDailyCheckIn(assessment.checkIn) : assessment.checkIn,
      } : assessment
      const dailyNotes = await options.readNotes?.(context.localDate).catch(() => null)
      const result = { content, _meta: {
        today: {
          ...today,
          dailyNotes,
          assessment,
          checkIn,
          ...session,
          ...(handoff ? { assessmentGuidance: handoff } : {}),
        },
        ...(options.activityEnabled ? { activityEnabled: true } : {}),
        ...(options.nutritionEnabled ? { nutritionEnabled: true } : {}),
        ...(options.checkInEnabled ? { checkInEnabled: true } : {}),
        ...(options.sessionDraftSavingEnabled ? { sessionDraftSavingEnabled: true } : {}),
      } }
      if (dailyNotes && JSON.stringify(result).length > COACHING_CONTEXT_MAX_CHARACTERS) {
        result._meta.today.dailyNotes = null
      }
      if (JSON.stringify(result).length > COACHING_CONTEXT_MAX_CHARACTERS) {
        throw new CoachingContextError(503, 'Today exceeds the bounded response budget')
      }
      return result
    },
  }
}
