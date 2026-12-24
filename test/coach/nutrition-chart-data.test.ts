import { expect, it } from 'vitest'
import { nutritionChartData } from '../../app/lib/coach/nutrition-chart-data'
import type { WhoopEnergyCycle } from '../../app/lib/whoop/cycle-energy'

const window = { timezone: 'America/Chicago' }
const date = (d: number) => '2026-11-' + String(d).padStart(2, '0')
const days = Array.from({ length: 7 }, (_, i) => ({ date: date(i + 2), status: 'logged' as const, calories: 2000 }))
// 04:00 UTC on Monday is still Sunday in Chicago.
const cycles: WhoopEnergyCycle[] = days.map((_, i) => ({
  cycleId: String(i + 1), providerOffset: '-06:00', status: 'closed', estimatedKcal: 2500, kilojoules: 10460,
  startAt: date(i + 3) + 'T04:00:00Z', endAt: date(i + 4) + 'T04:00:00Z',
  providerUpdatedAt: date(i + 4) + 'T04:01:00Z',
}))
const history = { window, days, entries: [], whoopEnergy: { status: 'available' as const, cycles } }

it('counts a closed Sunday cycle once by local start, even when it ends on Monday', () => {
  const result = nutritionChartData({ ...history, days: [...days, { date: date(9), calories: null, status: 'no_records' }] }, date(10))
  expect(result.weeks).toEqual([
    { start: date(2), end: date(8), comparison: null, intake: 14000, loggedDays: 7, burn: 17500, cycles: 7,
      intakePartial: false, burnPartial: false, partialWeek: false },
    { start: date(9), end: date(9), comparison: null, intake: null, loggedDays: 0, burn: null, cycles: 0,
      intakePartial: true, burnPartial: true, partialWeek: true },
  ])
})

it('excludes overlapping and open cycles and marks incomplete meal coverage', () => {
  const { weeks } = nutritionChartData({ ...history,
    days: [{ ...days[0], status: 'partial' }, ...days.slice(1)],
    whoopEnergy: { status: 'available', cycles: [
      ...cycles.slice(0, 6), { ...cycles[5], cycleId: '8' }, { ...cycles[6], status: 'open_at_update', endAt: null },
    ] },
  }, date(10))
  expect(weeks[0]).toMatchObject({ intake: 14000, intakePartial: true, burn: 12500, cycles: 5, burnPartial: true })
})

it('does not let an older open snapshot erase later closed cycles or change them across windows', () => {
  const stale: WhoopEnergyCycle = { ...cycles[0], status: 'open_at_update', endAt: null }
  const { weeks } = nutritionChartData({ ...history,
    whoopEnergy: { status: 'available', cycles: [stale, ...cycles.slice(1)] },
  }, date(10))
  expect(weeks[0]).toMatchObject({ burn: 15000, cycles: 6, burnPartial: true })

  const longer = nutritionChartData({ ...history,
    days: [{ ...days[0], date: date(1) }, ...days],
    whoopEnergy: { status: 'available', cycles: [
      { ...stale, cycleId: '8', startAt: date(2) + 'T04:00:00Z' }, ...cycles,
    ] },
  }, date(10))
  expect(longer.weeks[0]).toMatchObject({ burn: null, cycles: 0 })
  expect(longer.weeks[1]).toEqual(nutritionChartData(history, date(10)).weeks[0])
})

it('keeps a zero log, marks Sunday in progress, and uses only the latest measurement on a date', () => {
  const entry = { id: 'one', measuredOn: date(6), weightKg: 80, bodyFatPercent: 15, createdAt: date(6) + 'T13:00:00Z' }
  const result = nutritionChartData({ ...history, days: days.map(day => ({ ...day, calories: 0 })),
    whoopEnergy: { status: 'unavailable', cycles: [] },
    entries: [{ ...entry, id: 'two', weightKg: 81, bodyFatPercent: null, createdAt: date(6) + 'T14:00:00Z' }, entry],
  }, date(8))
  expect(result.weeks[0]).toMatchObject({ partialWeek: true, intake: 0, intakePartial: true, burn: null })
  expect(result.measurements).toEqual([{ date: date(6), weightKg: 81, bodyFatPercent: null }])
})

it('keeps a true zero, withholds unmatched revised intervals and aggregates before rounding', () => {
  const energy = cycles.slice(0, 2).map(c => ({ ...c, estimatedKcal: 2000.4, kilojoules: 2000.4 * 4.184 }))
  const cycleMatches = energy.map((c, i) => ({ ...c, endAt: c.endAt!, mealIds: ['meal-' + i],
    loggedIntake: { status: 'available' as const, kcal: i === 0 ? 0 : 4200, mealCount: 1, uncertainRows: 0 } }))
  const read = () => nutritionChartData({ ...history, whoopEnergy: { ...history.whoopEnergy, cycles: energy }, cycleMatches }, date(10))
  expect(read().daily[0].comparison).toMatchObject({ matched: 1, intake: 0, net: -2000 })
  expect(read().weeks[0].comparison).toMatchObject({ matched: 2, intake: 4200, net: 199 })
  cycleMatches[0].providerUpdatedAt = date(10) + 'T01:00:00Z'
  cycleMatches[1].startAt = cycles[0].startAt
  expect(read().weeks[0].comparison).toBeNull()
})

it('shows missing and open intervals as gaps, keeping a real zero and a separate update time', () => {
  const daily = nutritionChartData({ ...history,
    whoopEnergy: { status: 'available', cycles: [
      { ...cycles[0], estimatedKcal: 0, kilojoules: 0 },
      { ...cycles[1], status: 'missing_energy', estimatedKcal: null, kilojoules: null },
      { ...cycles[2], status: 'open_at_update', endAt: null },
    ] },
  }, date(10)).daily
  expect(daily.map(d => d.burn)).toEqual([0, null, null, null, null, null, null])
  expect(daily[1].intervals[0]).toMatchObject({ status: 'missing_energy', updatedAt: cycles[1].providerUpdatedAt })
  expect(daily[2].intervals[0]).toMatchObject({ status: 'open_at_update', timedIntake: null, burn: null })
  expect(daily[3].intervals).toHaveLength(0)
})
