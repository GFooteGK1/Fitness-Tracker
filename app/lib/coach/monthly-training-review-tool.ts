import { formatUTCAsLocalDateInZone, getZonedDateWindow } from '../timezone-utils'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CoachingContextError, contextObject } from './coaching-context'
import { assertVerifiedContextPrincipal, type AuthorizeContextRequest, type ContextToolPolicy } from './coaching-context-tool'
import { readDailyProgramming } from './daily-programming-review'
import { readMonthlyTrainingAdherence } from './monthly-training-adherence'
import { readMonthlyTrainingExposure } from './monthly-training-exposure'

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
    // A reference alone proves neither measurement method nor a dated follow-up.
    goalOutcomes: { status: 'not_assessed', improvement: null,
      reason: adherence.baselineLink === 'none_in_verified_schedule' ? 'no_linked_baseline'
        : adherence.baselineLink === 'unknown' ? 'goal_binding_unavailable' : 'comparable_observations_not_read' },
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
