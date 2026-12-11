import type { SupabaseClient } from '@supabase/supabase-js'
import { readNutritionCycleMeals, pairNutritionCycles } from '../nutrition-cycle-meals'
import { formatUTCAsLocalDateInZone, getZonedDateWindow } from '../timezone-utils'
import type { WhoopCycleEnergy } from '../whoop/cycle-energy'
import { parseWhoopProviderInstant } from '../whoop/provider-timing'

const minWeeklyCycles = 6
const maxWeeklyCycles = 14
const minWeeklySpanUs = BigInt(138 * 60 * 60 * 1_000_000)

type MatchedCycle = ReturnType<typeof pairNutritionCycles>[number]
type CyclePair = Pick<MatchedCycle, 'startAt' | 'endAt' | 'providerUpdatedAt' | 'estimatedKcal' | 'loggedIntake'>

type CycleReview = {
  latest: CyclePair | null
  week: CyclePair[] | null
}

const emptyReview: CycleReview = { latest: null, week: null }

/** Compare saved records on exact WHOOP intervals. Meal-log presence is not evidence of complete intake. */
export async function readNutritionCycleReview(
  db: SupabaseClient,
  owner: string,
  energy: WhoopCycleEnergy,
  weekStartUtc: string,
  timezone: string,
  readAt: string,
): Promise<CycleReview> {
  const weekStart = parseWhoopProviderInstant(weekStartUtc)
  if (energy.status !== 'available' || !weekStart) return emptyReview

  const timed = energy.cycles.flatMap(cycle => {
    const start = parseWhoopProviderInstant(cycle.startAt)
    const end = parseWhoopProviderInstant(cycle.endAt)
    return start ? [{ cycle, start, end }] : []
  })
  const recentEnded = timed.filter(item => item.end && item.end.us > weekStart.us)
  const scored = recentEnded.flatMap(item => item.end && item.cycle.status === 'closed' && item.cycle.estimatedKcal !== null
    ? [{ ...item, end: item.end, kcal: item.cycle.estimatedKcal }] : [])
  const latest = scored.at(-1)
  if (!latest || timed.some(item => item.cycle !== latest.cycle &&
      item.start.us < latest.end.us && (!item.end || item.end.us > latest.start.us))) return emptyReview

  // Only consecutive, non-overlapping cycles may be grouped. Keep a bounded
  // recent-week view and require close to six days of actual cycle coverage.
  const first = scored[0]
  const inWeekStart = first.start.us > weekStart.us ? first.start.us : weekStart.us
  const weekly = scored.length >= minWeeklyCycles && scored.length <= maxWeeklyCycles &&
    scored.length === recentEnded.length &&
    latest.end.us - inWeekStart >= minWeeklySpanUs &&
    scored.every((item, index) => index === 0 || scored[index - 1].end.us === item.start.us) &&
    !timed.some(item => !item.end && item.start.us < latest.end.us)
  const windows = weekly ? scored : [latest]
  const startDate = formatUTCAsLocalDateInZone(windows[0].cycle.startAt, timezone)
  const endDate = formatUTCAsLocalDateInZone(latest.end.raw, timezone)
  const meals = await Promise.resolve().then(() => readNutritionCycleMeals(
    db, owner, getZonedDateWindow(startDate, endDate, timezone, 32), readAt,
  )).catch(() => ({ rows: [], count: null, complete: false, latestSavedChangeAt: null }))
  const pairs: CyclePair[] = pairNutritionCycles({ ...energy, cycles: windows.map(item => item.cycle) }, meals, timezone)
    .map(({ startAt, endAt, providerUpdatedAt, estimatedKcal, loggedIntake }) =>
      ({ startAt, endAt, providerUpdatedAt, estimatedKcal: Math.round(estimatedKcal), loggedIntake }))
  return {
    latest: pairs.at(-1) ?? null,
    week: weekly && pairs.length === windows.length && pairs.every(pair => pair.loggedIntake.status === 'available') ? pairs : null,
  }
}
