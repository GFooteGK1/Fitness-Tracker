import { latestMeasurementsByDate, type BodyCompositionEntry, type NutritionDay } from '../body-composition/trends'
import type { WhoopCycleEnergy } from '../whoop/cycle-energy'
import { formatUTCAsLocalDateInZone } from '../timezone-utils'
import { parseWhoopProviderInstant } from '../whoop/provider-timing'
import type { readNutritionTrends } from '../body-composition/read-trends'

type Trends = Awaited<ReturnType<typeof readNutritionTrends>>
type Source = Trends['mealSources'][number]

type History = {
  days: NutritionDay[]
  entries: BodyCompositionEntry[]
  whoopEnergy: Pick<WhoopCycleEnergy, 'cycles' | 'status'>
  window: { timezone: string }
} & Partial<Pick<Trends, 'mealSources' | 'cycleMatches' | 'readAt'>>

type Interval = {
  burn: number | null
  timedIntake: Trends['cycleMatches'][number]['loggedIntake'] | null
}

// Keep both totals on the same denominator. A partial meal subtotal cannot
// stand in for the whole interval. Round only after summing the matched set.
function comparison(intervals: Interval[]) {
  let intake = 0, burn = 0, matched = 0
  for (const { burn: energy, timedIntake: log } of intervals) {
    if (log?.status !== 'available' || !log.mealCount || log.uncertainRows ||
        log.kcal === null || log.kcal < 0 || energy === null || energy < 0) continue
    intake += log.kcal
    burn += energy
    matched++
  }
  if (!matched || !Number.isFinite(intake) || !Number.isFinite(burn)) return null
  return { matched, intake, burn, net: Math.round(intake) - Math.round(burn) }
}

function intakeFor(day: NutritionDay, meals?: Source[]) {
  if (!meals) return { intake: day.calories, reviewed: day.calories, pending: 0, estimated: 0, mealCount: 0,
    pendingCount: 0, estimatedCount: 0 }
  let reviewed = 0, pending = 0, estimated = 0, mealCount = 0, pendingCount = 0, estimatedCount = 0
  for (const meal of meals) {
    const kcal = meal.calories
    if (kcal === null || !Number.isFinite(kcal) || kcal < 0) continue
    mealCount++
    if (meal.needsReview) {
      pending += kcal
      pendingCount++
    } else reviewed += kcal
    // A reviewed estimate is still an estimate. This is a subset, not a third addend.
    if (meal.estimated) {
      estimated += kcal
      estimatedCount++
    }
  }
  const intake = mealCount && Number.isFinite(reviewed + pending) ? reviewed + pending : null
  return { intake, reviewed: intake === null ? null : reviewed, pending, estimated, mealCount, pendingCount, estimatedCount }
}

/** Read-only display projection. Use complete calendar rows, before source IDs are capped for chat. */
export function nutritionChartData({ days, entries, whoopEnergy, window, mealSources, cycleMatches, readAt }: History, today: string) {
  const byDate = latestMeasurementsByDate(entries)
  const measurements = days.flatMap(({ date }) => {
    const entry = byDate.get(date)
    return entry ? [{ date, weightKg: entry.weightKg, bodyFatPercent: entry.bodyFatPercent }] : []
  })

  // Intervals are validated by readWhoopCycleEnergy. Don't count either side of an overlap.
  const cycles = whoopEnergy.cycles.map(cycle => ({
    ...cycle,
    date: formatUTCAsLocalDateInZone(cycle.startAt, window.timezone),
    start: parseWhoopProviderInstant(cycle.startAt)!.us,
    end: parseWhoopProviderInstant(cycle.endAt)?.us,
  }))
  // An open snapshot marks its week partial. It cannot establish an overlap with later cycles.
  const overlaps = new Set(cycles.filter(cycle => {
    const { start, end } = cycle
    return cycle.overlapsPriorCycle || end !== undefined && cycles.some(other =>
      other !== cycle && other.end !== undefined && other.start < end && other.end > start)
  }))
  const usable = cycles.filter(cycle => cycle.status === 'closed' && cycle.end !== undefined &&
    cycle.estimatedKcal !== null && !overlaps.has(cycle))
  const matches = new Map(cycleMatches?.map(match => [match.cycleId, match]))
  function matchedLog(cycle: typeof cycles[number]) {
    const match = matches.get(cycle.cycleId)
    return whoopEnergy.status === 'available' && usable.includes(cycle) &&
      match?.startAt === cycle.startAt && match.endAt === cycle.endAt &&
      match.providerUpdatedAt === cycle.providerUpdatedAt && match.estimatedKcal === cycle.estimatedKcal
      ? match.loggedIntake : null
  }
  // The reader orders by cycle start. A late correction to an old record does not refresh the latest cycle.
  const latestUpdate = cycles.at(-1)?.providerUpdatedAt ?? null
  const stale = Boolean(readAt && latestUpdate && days.at(-1)?.date === today &&
    Date.parse(readAt) - Date.parse(latestUpdate) > 86_400_000)
  const daily = days.map(day => {
    const local = cycles.filter(cycle => cycle.date === day.date)
    const closed = local.filter(cycle => usable.includes(cycle))
    const intake = intakeFor(day, mealSources?.filter(row => row.date === day.date))
    const intervals = local.map(cycle => ({
      startAt: cycle.startAt, endAt: cycle.endAt, updatedAt: cycle.providerUpdatedAt,
      status: overlaps.has(cycle) ? 'overlap' : cycle.status,
      burn: usable.includes(cycle) ? cycle.estimatedKcal : null,
      timedIntake: matchedLog(cycle),
    }))
    return {
      start: day.date, end: day.date, ...intake,
      intakePartial: day.status !== 'logged' || day.date === today,
      burn: closed.length ? closed.reduce((total, cycle) => total + cycle.estimatedKcal!, 0) : null,
      cycles: closed.length,
      burnPartial: whoopEnergy.status !== 'available' || !closed.length || closed.length !== local.length ||
        closed.some((cycle, i) => i > 0 && closed[i - 1].end !== cycle.start),
      intervals, comparison: comparison(intervals),
    }
  })

  // The input dates are consecutive civil labels. Use UTC only to find the weekday of each label.
  const groups: History['days'][] = []
  for (const day of days) {
    if (!groups.length || new Date(day.date + 'T00:00:00Z').getUTCDay() === 1) groups.push([])
    groups[groups.length - 1].push(day)
  }

  const weeks = groups.map(group => {
    const start = group[0].date
    const end = group[group.length - 1].date
    const partialWeek = group.length < 7 || end >= today
    const week = daily.filter(day => day.start >= start && day.start <= end)
    const logged = week.filter(day => day.intake !== null)
    const closed = usable.filter(cycle => cycle.date >= start && cycle.date <= end)
    const cycleDays = new Set(closed.map(cycle => cycle.date)).size
    const contiguous = closed.every((cycle, index) => index === 0 || closed[index - 1].end === cycle.start)
    return {
      start, end, partialWeek, comparison: comparison(week.flatMap(day => day.intervals)),
      intake: logged.length ? logged.reduce((total, day) => total + day.intake!, 0) : null,
      ...(mealSources ? {
        reviewed: logged.length ? logged.reduce((sum, day) => sum + day.reviewed!, 0) : null,
        pending: logged.reduce((sum, day) => sum + day.pending, 0),
        estimated: logged.reduce((sum, day) => sum + day.estimated, 0),
        pendingCount: logged.reduce((sum, day) => sum + day.pendingCount, 0),
        estimatedCount: logged.reduce((sum, day) => sum + day.estimatedCount, 0),
      } : {}),
      loggedDays: logged.length,
      intakePartial: partialWeek || group.some(day => day.status !== 'logged'),
      burn: closed.length ? closed.reduce((total, cycle) => total + cycle.estimatedKcal!, 0) : null,
      cycles: closed.length,
      burnPartial: partialWeek || whoopEnergy.status !== 'available' || cycleDays < 7 || !contiguous ||
        cycles.some(cycle => cycle.date >= start && cycle.date <= end && !closed.includes(cycle)),
    }
  })
  return { weeks, daily, measurements, latestUpdate, stale, coverage: whoopEnergy.status }
}
