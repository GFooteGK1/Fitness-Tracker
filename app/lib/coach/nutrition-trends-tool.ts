import { readNutritionTrends, trendsWindow, type TrendsRequest } from '../body-composition/read-trends'
import { nutritionChartData } from './nutrition-chart-data'
import { COACHING_CONTEXT_MAX_CHARACTERS, CoachingContextError, contextObject } from './coaching-context'
import { assertVerifiedContextPrincipal, type AuthorizeContextRequest, type ContextToolPolicy } from './coaching-context-tool'

export const nutritionTrendsTool = {
  name: 'get_nutrition_trends',
  title: 'Read nutrition and body composition trends',
  description: 'Use for 30- or 90-day questions about logged calories, dated weight and body fat, or estimated WHOOP cycle energy. Returns current corrected owner records, coverage, gaps and source references. Explain missing data and use descriptive comparisons. Saved meal totals cannot establish full intake, a deficit or a surplus.',
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['days', 'timezone'],
    properties: {
      days: { type: 'integer', enum: [30, 90] },
      endDate: { type: 'string', format: 'date', description: 'Inclusive local date. Defaults to the athlete’s current local date.' },
      timezone: { type: 'string', maxLength: 100, description: 'Athlete’s named IANA time zone. Ask if unknown.' },
    },
  },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
} as const

export function createNutritionTrendsTool(authorize: AuthorizeContextRequest, policy: ContextToolPolicy) {
  return {
    async call(input: unknown) {
      if (!contextObject(input) || Object.keys(input).some(key => !['days', 'timezone', 'endDate'].includes(key)) ||
        (input.days !== 30 && input.days !== 90) || typeof input.timezone !== 'string' ||
        (Object.hasOwn(input, 'endDate') && typeof input.endDate !== 'string')) {
        throw new CoachingContextError(400, 'Supply 30 or 90 days, a named IANA time zone and an optional end date')
      }
      const readAt = new Date().toISOString()
      const request: TrendsRequest = { days: input.days, timezone: input.timezone, endDate: input.endDate as string | undefined }
      let window: ReturnType<typeof trendsWindow>
      try {
        window = trendsWindow(request, readAt)
      } catch {
        throw new CoachingContextError(400, 'Supply a valid local date range and named IANA time zone')
      }
      const { principal, db } = await authorize()
      assertVerifiedContextPrincipal(principal, policy)
      const identity = await db.auth.getUser()
      if (identity.error || identity.data.user?.id !== principal.subject) throw new CoachingContextError(401, 'Authenticated subject mismatch')
      const trends = await readNutritionTrends(db, principal.subject, window, readAt)
      // Keep aggregates over the whole range. Send the newest correction sources
      // first, and tell the caller when a narrower/earlier window is needed.
      const entries = trends.entries.slice(0, 200)
      const mealSources = trends.mealSources.slice(-200)
      const structuredContent = {
        ...trends, entries, mealSources,
        sourceDetails: {
          weighIns: { returned: entries.length, available: trends.entries.length },
          meals: { returned: mealSources.length, available: trends.mealSources.length },
        },
      }
      if (JSON.stringify(structuredContent).length > COACHING_CONTEXT_MAX_CHARACTERS) {
        throw new CoachingContextError(503, 'This Nutrition result is too large. Request a shorter window or an earlier end date.')
      }
      return {
        content: [{ type: 'text' as const, text: 'SociusFit saved nutrition trends. Describe the observed records and state their coverage and limits.' }],
        _meta: { nutritionCharts: nutritionChartData(trends, window.today) },
        structuredContent,
      }
    },
  }
}
