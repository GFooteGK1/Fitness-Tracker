import type { WhoopCycleEnergy } from '../whoop/cycle-energy'
import { isWithinTolerance } from '../adherence-calculator'

export type BodyCompositionEntry = {
  id: string
  measuredOn: string
  weightKg: number
  bodyFatPercent: number | null
  createdAt: string
}

export type NutritionDay = {
  date: string
  calories: number | null
  status: 'logged' | 'no_records' | 'partial' | 'unavailable'
}

export type NutritionTarget =
  | { status: 'available'; calories: number; tolerancePct: number }
  | { status: 'not_configured' | 'unavailable' }

export type BodyCompositionHistory = {
  entries: BodyCompositionEntry[]
  days: NutritionDay[]
  target: NutritionTarget
  whoopEnergy?: WhoopCycleEnergy
  calories?: ReturnType<typeof summarizeCalories>
  composition?: ReturnType<typeof summarizeComposition>
  coverage?: { composition: { status: string } }
}

type MealCalories = { date: string; calories: number | null; needsReview?: boolean }

function isCalorieTotal(value: number | null): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

/** The caller supplies validated, owner-scoped meal rows and local calendar dates. */
export function buildNutritionDays(
  dates: readonly string[],
  meals: readonly MealCalories[],
  complete: boolean,
): NutritionDay[] {
  const mealsByDate = new Map<string, { full: boolean; count: number; calories: number }>()

  for (const meal of meals) {
    const summary = mealsByDate.get(meal.date) ?? { full: true, count: 0, calories: 0 }
    if (meal.needsReview || !isCalorieTotal(meal.calories)) {
      summary.full = false
    } else {
      summary.count += 1
      summary.calories += meal.calories
    }
    mealsByDate.set(meal.date, summary)
  }

  return dates.map(date => {
    const summary = mealsByDate.get(date)
    if (!summary) return { date, calories: null, status: complete ? 'no_records' : 'unavailable' }

    const calories = summary.count > 0 && Number.isFinite(summary.calories) ? summary.calories : null
    return { date, calories, status: complete && summary.full && calories !== null ? 'logged' : 'partial' }
  })
}

function creationOrder(left: BodyCompositionEntry, right: BodyCompositionEntry): number {
  const timeDifference = Date.parse(left.createdAt) - Date.parse(right.createdAt)
  if (timeDifference) return timeDifference

  // PostgreSQL can return sub-millisecond precision that JavaScript Date truncates.
  const fraction = (value: string) => Number(value.match(/:\d{2}(\.\d+)(?:Z|[+-]\d{2}:?\d{2})$/i)?.[1] ?? 0)
  return fraction(left.createdAt) - fraction(right.createdAt) || left.id.localeCompare(right.id)
}

export function latestMeasurementsByDate(entries: readonly BodyCompositionEntry[]) {
  const latestByDate = new Map<string, BodyCompositionEntry>()
  for (const entry of entries) {
    const previous = latestByDate.get(entry.measuredOn)
    if (!previous || creationOrder(entry, previous) > 0) latestByDate.set(entry.measuredOn, entry)
  }

  return latestByDate
}

export function summarizeComposition(entries: readonly BodyCompositionEntry[]) {
  const latestByDate = latestMeasurementsByDate(entries)
  const dates = [...latestByDate.keys()].sort()
  const first = latestByDate.get(dates[0]) ?? null
  const latest = latestByDate.get(dates[dates.length - 1]) ?? null
  const canCompare = dates.length > 1 && first && latest
  return {
    measuredDays: dates.length,
    first,
    latest,
    weightChangeKg: canCompare ? latest.weightKg - first.weightKg : null,
    bodyFatChangePoints: canCompare && latest.bodyFatPercent !== null && first.bodyFatPercent !== null
      ? latest.bodyFatPercent - first.bodyFatPercent : null,
  }
}

/** Compare the saved logs for complete local dates with the current calorie target. */
export function summarizeCalories(days: readonly NutritionDay[], target: NutritionTarget, today: string) {
  const elapsed = days.filter(day => day.date < today)
  const logged: number[] = []
  let noRecordDays = 0
  let partialDays = 0
  let unavailableDays = 0

  for (const day of elapsed) {
    if (day.status === 'logged' && isCalorieTotal(day.calories)) logged.push(day.calories)
    else if (day.status === 'no_records') noRecordDays += 1
    else if (day.status === 'partial') partialDays += 1
    else unavailableDays += 1
  }

  const totalCalories = logged.reduce((total, calories) => total + calories, 0)
  const averageLoggedCalories = logged.length > 0 && Number.isFinite(totalCalories) ? totalCalories / logged.length : null
  const comparison = target.status === 'available' && averageLoggedCalories !== null
    ? {
        averageTargetDelta: averageLoggedCalories - target.calories,
        withinTargetDays: logged.filter(calories => isWithinTolerance(calories, target.calories, target.tolerancePct)).length,
      }
    : { averageTargetDelta: null, withinTargetDays: null }

  return {
    elapsedDays: elapsed.length,
    loggedDays: logged.length,
    noRecordDays,
    partialDays,
    unavailableDays,
    averageLoggedCalories,
    ...comparison,
  }
}
