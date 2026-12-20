import type { SupabaseClient } from '@supabase/supabase-js'
import { formatUTCAsLocalDateInZone, getZonedDateWindow } from '../timezone-utils'
import { readWhoopCycleEnergy } from '../whoop/cycle-energy'
import { readNutritionCycleMeals, pairNutritionCycles } from '../nutrition-cycle-meals'
import { buildNutritionDays, summarizeCalories, summarizeComposition, type BodyCompositionEntry } from './trends'

import { calendarAnchor, entryFromRow, measurementFields, measurementTable } from './measurements'

const DAY_MS = 86_400_000
const ENTRY_PAGE_SIZE = 500

async function readEntries(db: SupabaseClient, owner: string, startDate: string, endDate: string) {
  const entries: BodyCompositionEntry[] = []
  const seen = new Set<string>()
  let expectedCount: number | null = null

  do {
    const offset = entries.length
    const { data, error, count } = await db.from(measurementTable).select(measurementFields, { count: 'exact' })
      .eq('user_id', owner).gte('measured_on', startDate).lte('measured_on', endDate)
      .order('measured_on', { ascending: false }).order('created_at', { ascending: false })
      .order('id', { ascending: false }).range(offset, offset + ENTRY_PAGE_SIZE - 1)
    if (error || !Array.isArray(data) || count === null || !Number.isSafeInteger(count) ||
        (expectedCount !== null && count !== expectedCount) || count < offset + data.length ||
        (data.length === 0 && offset < count)) throw new Error('Measurement history is unavailable')
    expectedCount = count
    for (const row of data) {
      const entry = entryFromRow(row, owner)
      if (seen.has(entry.id) || entry.measuredOn < startDate || entry.measuredOn > endDate) {
        throw new Error('Measurement history is unavailable')
      }
      seen.add(entry.id)
      entries.push(entry)
    }
  } while (entries.length < expectedCount)

  return entries
}

export type TrendsRequest = { days: 30 | 90; endDate?: string; timezone: string }

export function trendsWindow(input: TrendsRequest, readAt: string) {
  if (input.days !== 30 && input.days !== 90) throw new RangeError('Choose 30 or 90 days')
  const today = formatUTCAsLocalDateInZone(readAt, input.timezone)
  const endDate = input.endDate ?? today
  const anchor = calendarAnchor(endDate)
  if (anchor === null || endDate > today) throw new RangeError('Invalid ending date')
  const dates = Array.from({ length: input.days }, (_, index) =>
    new Date(anchor - (input.days - 1 - index) * DAY_MS).toISOString().slice(0, 10))
  return { dates, today, ...getZonedDateWindow(dates[0], endDate, input.timezone, input.days) }
}

/** Shared projection for the authenticated web route and the owner-only chat tool. */
export async function readNutritionTrends(db: SupabaseClient, owner: string, window: ReturnType<typeof trendsWindow>, readAt: string,
  mode: 'standard' | 'plugin-trends' = 'standard') {
  const [measurements, meals, whoopEnergy] = await Promise.all([
    readEntries(db, owner, window.startDate, window.endDate).catch(() => null),
    readNutritionCycleMeals(db, owner, window, readAt, mode),
    readWhoopCycleEnergy(db, owner, { ...window, asOf: readAt, checkLeadingOverlap: mode === 'plugin-trends' }),
  ])
  const entries = measurements ?? []
  const target = { status: 'unavailable' } as const
  const days = buildNutritionDays(window.dates, meals.rows, meals.complete)
  const calories = summarizeCalories(days, target, window.today)
  const composition = summarizeComposition(entries)
  // An old snapshot with no end cannot establish an overlap with later completed cycles.
  const matchable = mode === 'plugin-trends'
    ? { ...whoopEnergy, cycles: whoopEnergy.cycles.filter(cycle => cycle.endAt !== null) } : whoopEnergy
  const cycleMatches = pairNutritionCycles(matchable, meals, window.timezone)
  return {
    schemaVersion: 1,
    window: { startDate: window.startDate, endDate: window.endDate, timezone: window.timezone,
      startAt: window.startUtc, endAtExclusive: window.endUtcExclusive, days: window.days },
    readAt,
    units: { intake: 'kcal', whoopOriginal: 'kJ', whoopDerived: 'kcal', weight: 'kg', bodyFat: 'percent', bodyFatChange: 'percentage points' },
    days, entries, target, whoopEnergy, cycleMatches,
    calories, composition,
    coverage: {
      meals: { savedRows: meals.count, returnedRows: meals.rows.length, retrievalComplete: meals.complete,
        latestSavedChangeAt: meals.latestSavedChangeAt, unknownEatingTimeRows: meals.rows.filter(row => !row.eatenAt).length,
        fullIntake: 'unknown' },
      composition: { status: measurements === null ? 'unavailable' : entries.length ? 'available' : 'no_records',
        measuredDays: composition.measuredDays, windowDays: window.days, source: 'manual weigh-ins',
        latestMeasuredOn: composition.latest?.measuredOn ?? null, correctionTime: 'not_stored' },
      whoop: { observedTimedCycles: whoopEnergy.observedCycles, scoredClosedCycles: whoopEnergy.scoredClosedCycles,
        cyclesWithTimedLoggedIntake: cycleMatches.filter(match => match.loggedIntake.status === 'available').length,
        latestProviderUpdateAt: whoopEnergy.cycles.reduce<string | null>((latest, cycle) =>
          !latest || Date.parse(cycle.providerUpdatedAt) > Date.parse(latest) ? cycle.providerUpdatedAt : latest, null),
        deviceCoverage: 'unknown' },
    },
    // Source IDs refer to current corrected records. Fetch the record before editing.
    mealSources: meals.rows.map(({ entityId, revision, date, eatenAt, storedAt, savedAt, calories, needsReview, estimated }) =>
      ({ entityId, revision, date, eatenAt, storedAt, savedAt, calories, needsReview,
        ...(mode === 'plugin-trends' && estimated ? { estimated } : {}) })),
    historicalTargets: { status: 'unverified' },
    limitations: [
      'Calendar food totals use saved dates in the requested time zone. A stored timestamp may stand for a reported date or logging time. The original reporting time zone may be unavailable.',
      'Only saved timestamps with bound athlete-reported eating-time evidence qualify for cycle intake. Earlier entries without that evidence remain untimed. Uncertain timing on an overlapping local date makes the pair partial.',
      'Use get_activity_record with kind meal and entityId to inspect the current revision before an explicit correction. For a manual weigh-in correction, select the saved entry by its ID and open a Nutrition review if available. Nutrition Trends on the web also supports correction.',
      'Describe logged calories, dated measurements and separately estimated WHOOP energy with their denominators. Do not infer a deficit, surplus, complete intake, device wear, causality, or an APEX performance change.',
      'Historical target applicability is unverified. Preserve the athlete’s targets. Use the athlete’s stated or saved goal to frame descriptive observations.',
    ],
  }
}
