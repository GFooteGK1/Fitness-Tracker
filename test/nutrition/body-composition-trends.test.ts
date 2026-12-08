import { describe, expect, it } from 'vitest'
import {
  buildNutritionDays,
  summarizeCalories,
  summarizeComposition,
  type BodyCompositionEntry,
  type NutritionDay,
  type NutritionTarget,
} from '../../app/lib/body-composition/trends'
import { formatUTCAsLocalDateInZone, getZonedDateWindow } from '../../app/lib/timezone-utils'

const dates = ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04']
const dailyTarget: NutritionTarget = { status: 'available', calories: 2_000, tolerancePct: 5 }

function entry(measuredOn: string, createdAt: string, weightKg: number, bodyFatPercent: number): BodyCompositionEntry {
  return { id: `${measuredOn}-${createdAt}`, measuredOn, createdAt, weightKg, bodyFatPercent }
}

describe('body composition summary', () => {
  it('uses measurement dates, with the latest saved entry winning each date', () => {
    const first = entry('2026-11-01', '2026-11-08T09:00:00Z', 80.5, 22.6)
    const prior = entry('2026-11-01', '2026-11-01T09:00:00Z', 81.5, 24.1)
    const middle = entry('2026-11-04', '2026-11-04T09:00:00Z', 83.7, 23.2)
    const latest = entry('2026-11-07', '2026-11-07T09:00:00Z', 79.4, 21.3)

    const summary = summarizeComposition([latest, prior, first, middle])
    expect(summary).toMatchObject({ measuredDays: 3, first, latest })
    expect(summary.weightChangeKg).toBeCloseTo(-1.1)
    expect(summary.bodyFatChangePoints).toBeCloseTo(-1.3)
  })

  it('does not treat multiple same-day entries as a trend', () => {
    const earlier = entry('2026-11-02', '2026-11-02T18:00:00.123456Z', 80, 22)
    const later = entry('2026-11-02', '2026-11-02T12:00:00.123457-06:00', 81, 23)

    expect(summarizeComposition([later, earlier])).toEqual({
      measuredDays: 1, first: later, latest: later, weightChangeKg: null, bodyFatChangePoints: null,
    })
    expect(summarizeComposition([])).toEqual({
      measuredDays: 0, first: null, latest: null, weightChangeKg: null, bodyFatChangePoints: null,
    })
  })
})

describe('daily saved calorie coverage', () => {
  it('keeps saved zero calories distinct from no records and sums complete logged days', () => {
    const days = buildNutritionDays(dates, [
      { date: dates[2], calories: 750 },
      { date: dates[0], calories: 0 },
      { date: dates[2], calories: 619.5 },
    ], true)

    expect(days).toEqual([
      { date: dates[0], status: 'logged', calories: 0 },
      { date: dates[1], status: 'no_records', calories: null },
      { date: dates[2], status: 'logged', calories: 1_369.5 },
      { date: dates[3], status: 'no_records', calories: null },
    ])
  })

  it('retains known subtotals without treating a bad or unreviewed row as zero', () => {
    const days = buildNutritionDays(dates, [
      { date: dates[0], calories: null },
      { date: dates[0], calories: 400 },
      { date: dates[1], calories: 600, needsReview: true },
      { date: dates[1], calories: 100 },
      { date: dates[2], calories: -20 },
      { date: dates[2], calories: Number.NaN },
    ], true)

    expect(days).toEqual([
      { date: dates[0], status: 'partial', calories: 400 },
      { date: dates[1], status: 'partial', calories: 100 },
      { date: dates[2], status: 'partial', calories: null },
      { date: dates[3], status: 'no_records', calories: null },
    ])
  })

  it('does not infer no records or complete dates from a truncated response', () => {
    expect(buildNutritionDays(dates.slice(0, 2), [{ date: dates[0], calories: 850 }], false)).toEqual([
      { date: dates[0], status: 'partial', calories: 850 },
      { date: dates[1], status: 'unavailable', calories: null },
    ])
  })

  it('keeps both repeated-hour meals and the civil midnight boundary across daylight saving time', () => {
    const timezone = 'America/Chicago'
    const window = getZonedDateWindow(dates[0], dates[1], timezone, 90)
    expect(window).toMatchObject({ days: 2, startUtc: '2026-11-01T05:00:00.000Z', endUtcExclusive: '2026-11-03T06:00:00.000Z' })

    const instants = ['2026-11-01T06:30:00Z', '2026-11-01T07:30:00Z', '2026-11-02T05:59:00Z', '2026-11-02T06:00:00Z']
    const meals = instants.map(instant => ({ date: formatUTCAsLocalDateInZone(instant, timezone), calories: 200 }))

    expect(buildNutritionDays(dates.slice(0, 2), meals, true)).toEqual([
      { date: dates[0], status: 'logged', calories: 600 },
      { date: dates[1], status: 'logged', calories: 200 },
    ])
  })
})

describe('calorie comparison with current goal', () => {
  it('uses only fully retrieved logged totals from elapsed civil dates', () => {
    const days: NutritionDay[] = [
      { date: '2026-10-28', status: 'logged', calories: 1_900 },
      { date: '2026-10-29', status: 'logged', calories: 2_200 },
      { date: '2026-10-30', status: 'no_records', calories: null },
      { date: '2026-10-31', status: 'partial', calories: 600 },
      { date: '2026-11-01', status: 'unavailable', calories: null },
      { date: '2026-11-02', status: 'logged', calories: 500 },
      { date: '2026-11-03', status: 'logged', calories: 500 },
    ]

    expect(summarizeCalories(days, dailyTarget, '2026-11-02')).toEqual({
      elapsedDays: 5, loggedDays: 2, noRecordDays: 1, partialDays: 1, unavailableDays: 1,
      averageLoggedCalories: 2_050, averageTargetDelta: 50, withinTargetDays: 1,
    })
  })

  it('keeps a valid logged zero in the mean and omits comparisons without a current target', () => {
    const days = buildNutritionDays(dates.slice(0, 2), [{ date: dates[0], calories: 0 }], true)

    expect(summarizeCalories(days, { status: 'not_configured' }, dates[2])).toEqual({
      elapsedDays: 2, loggedDays: 1, noRecordDays: 1, partialDays: 0, unavailableDays: 0,
      averageLoggedCalories: 0, averageTargetDelta: null, withinTargetDays: null,
    })
    expect(summarizeCalories(days, { status: 'unavailable' }, dates[2])).toMatchObject({
      averageLoggedCalories: 0, averageTargetDelta: null, withinTargetDays: null,
    })
  })

  it('omits an average and target comparison until an elapsed date has a logged total', () => {
    const days = buildNutritionDays(dates.slice(0, 2), [{ date: dates[1], calories: 2_000 }], true)

    expect(summarizeCalories(days, dailyTarget, dates[1])).toEqual({
      elapsedDays: 1, loggedDays: 0, noRecordDays: 1, partialDays: 0, unavailableDays: 0,
      averageLoggedCalories: null, averageTargetDelta: null, withinTargetDays: null,
    })
  })

  it('counts exact equality with a zero-tolerance calorie target', () => {
    const days = buildNutritionDays(dates.slice(0, 2), [
      { date: dates[0], calories: 2_000 }, { date: dates[1], calories: 2_000.25 },
    ], true)
    expect(summarizeCalories(days, { ...dailyTarget, tolerancePct: 0 }, dates[2])).toMatchObject({
      loggedDays: 2, averageLoggedCalories: 2_000.125, averageTargetDelta: 0.125, withinTargetDays: 1,
    })
  })
})
