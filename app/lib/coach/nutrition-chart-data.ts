import { latestMeasurementsByDate, type BodyCompositionEntry, type NutritionDay } from '../body-composition/trends'
import type { WhoopCycleEnergy } from '../whoop/cycle-energy'
import { formatUTCAsLocalDateInZone } from '../timezone-utils'
import { parseWhoopProviderInstant } from '../whoop/provider-timing'

type History = {
  days: NutritionDay[]
  entries: BodyCompositionEntry[]
  whoopEnergy: Pick<WhoopCycleEnergy, 'cycles' | 'status'>
  window: { timezone: string }
}

/** Read-only display projection. Use complete calendar rows, before source IDs are capped for chat. */
export function nutritionChartData({ days, entries, whoopEnergy, window }: History, today: string) {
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
  const usable = cycles.filter(cycle => {
    const { start, end } = cycle
    if (cycle.status !== 'closed' || end === undefined || cycle.estimatedKcal === null) return false
    return !cycles.some(other => other !== cycle && other.end !== undefined && other.start < end && other.end > start)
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
    const logged = group.filter(day => day.calories !== null)
    const closed = usable.filter(cycle => cycle.date >= start && cycle.date <= end)
    const cycleDays = new Set(closed.map(cycle => cycle.date)).size
    const contiguous = closed.every((cycle, index) => index === 0 || closed[index - 1].end === cycle.start)
    return {
      start, end, partialWeek,
      intake: logged.length ? logged.reduce((total, day) => total + day.calories!, 0) : null,
      loggedDays: logged.length,
      intakePartial: partialWeek || group.some(day => day.status !== 'logged'),
      burn: closed.length ? closed.reduce((total, cycle) => total + cycle.estimatedKcal!, 0) : null,
      cycles: closed.length,
      burnPartial: partialWeek || whoopEnergy.status !== 'available' || cycleDays < 7 || !contiguous ||
        cycles.some(cycle => cycle.date >= start && cycle.date <= end && !closed.includes(cycle)),
    }
  })
  return { weeks, measurements }
}
