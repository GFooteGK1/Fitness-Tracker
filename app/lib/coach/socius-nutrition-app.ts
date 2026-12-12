import type { SupabaseClient } from '@supabase/supabase-js'
import type { MacroTotals } from '../types/food-tracking'
import { formatUTCAsLocalDateInZone, getZonedDateWindow } from '../timezone-utils'
import { readWhoopCycleEnergy, type WhoopCycleEnergy } from '../whoop/cycle-energy'
import { readNutritionCycleReview } from './nutrition-cycle-review'
import { readOwnedCurrentTargets, readOwnedMealTotals, readOwnedMeals, readStoredDecimal } from '../owned-nutrition-read'
import { CoachingContextError, contextObject } from './coaching-context'
import { assertVerifiedContextPrincipal, type AuthorizeContextRequest, type ContextToolPolicy } from './coaching-context-tool'

export const sociusNutritionTool = {
  name: 'read_socius_nutrition',
  title: 'Read today’s SociusFit nutrition',
  description: 'Read the athlete’s current macro targets and totals from their saved meals for today in their local time zone.',
  inputSchema: {
    type: 'object',
    properties: { timezone: { type: 'string', maxLength: 100 } },
    required: ['timezone'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  _meta: { ui: { visibility: ['app'] } },
} as const

type MissingReading = { status: 'no_records' | 'unavailable' }

type NutritionMeasurement = MissingReading | {
  status: 'available'
  measuredOn: string
  weightKg: number
  bodyFatPercent: number | null
}

const dayMs = 86_400_000
const cycleLookbackDays = 30

async function readMeasurement(db: SupabaseClient, owner: string, localDate: string, since?: string): Promise<NutritionMeasurement> {
  try {
    const query = db.from('body_composition_measurements')
      .select('user_id,measured_on,weight_kg,body_fat_percent')
      .eq('user_id', owner).lte('measured_on', localDate)
    const { data, error } = await (since ? query.gte('measured_on', since) : query)
      .order('measured_on', { ascending: since !== undefined }).order('created_at', { ascending: false })
      .order('id', { ascending: false }).limit(1)
    if (error || !Array.isArray(data) || data.length > 1) return { status: 'unavailable' }
    if (data.length === 0) return { status: 'no_records' }

    const row = data[0]
    const measuredOn = row?.measured_on
    const date = new Date(measuredOn + 'T00:00:00.000Z')
    const weightKg = readStoredDecimal(row?.weight_kg)
    const bodyFatPercent = readStoredDecimal(row?.body_fat_percent)
    if (row?.user_id !== owner || typeof measuredOn !== 'string' || !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== measuredOn || measuredOn > localDate || (since && measuredOn < since) ||
        weightKg === null || weightKg < 20 || weightKg > 500 ||
        (row.body_fat_percent !== null && (bodyFatPercent === null || bodyFatPercent <= 0 || bodyFatPercent >= 100))) {
      return { status: 'unavailable' }
    }
    return { status: 'available', measuredOn, weightKg, bodyFatPercent }
  } catch {
    return { status: 'unavailable' }
  }
}

function readRecentCycleEnergy(db: SupabaseClient, owner: string, readAt: string) {
  const now = Date.parse(readAt)
  return readWhoopCycleEnergy(db, owner, {
    startUtc: new Date(now - cycleLookbackDays * dayMs).toISOString(),
    endUtcExclusive: new Date(now + 1).toISOString(),
    asOf: readAt,
  })
}

function latestCycle(energy: WhoopCycleEnergy, readAt: string) {
  const now = Date.parse(readAt)
  const cycle = energy.cycles.at(-1)
  if (energy.status !== 'available' || !cycle || cycle.status === 'outside_period') {
    return { status: energy.status === 'no_records' ? 'no_records' : 'unavailable' } satisfies MissingReading
  }
  const { status, startAt, endAt, providerUpdatedAt, estimatedKcal } = cycle
  return {
    status, startAt, endAt, providerUpdatedAt,
    estimatedKcal: estimatedKcal === null ? null : Math.round(estimatedKcal),
    stale: now - Date.parse(providerUpdatedAt) > dayMs,
  }
}

const dailyMealLimit = 24
const dailyItemLimit = 20

async function readDailyMealList(db: SupabaseClient, owner: string, window: ReturnType<typeof getZonedDateWindow>) {
  try {
    const { data, count, error } = await readOwnedMeals(db, owner, window, dailyMealLimit)
    const start = Date.parse(window.startUtc), end = Date.parse(window.endUtcExclusive)
    if (error || !data || data.length > dailyMealLimit || data.some(row => {
      const at = Date.parse(row.meal_timestamp)
      return typeof row.id !== 'string' || !row.id || !(at >= start && at < end)
    }) || new Set(data.map(row => row.id)).size !== data.length) return null

    const text = (value: unknown) => typeof value === 'string' ? value.trim().slice(0, 160) : ''
    const macro = (value: unknown) => {
      const stored = readStoredDecimal(value)
      return stored !== null && stored >= 0 ? stored : null
    }
    return {
      complete: count === data.length,
      entries: data.map(row => {
        const storedItems: unknown[] = Array.isArray(row.items) ? row.items : []
        const items = storedItems.slice(0, dailyItemLimit).flatMap(item => {
          if (!contextObject(item)) return []
          const food = text(item.food)
          return food ? [{ food, portion: text(item.portion) }] : []
        })
        return {
          id: row.id,
          timing: text(row.meal_timing),
          calories: macro(row.total_calories),
          protein: macro(row.total_protein),
          items,
          itemsComplete: Array.isArray(row.items) && items.length === storedItems.length,
        }
      }),
    }
  } catch {
    return null
  }
}

type NutritionView = {
  date: string
  timezone: string
  readAt: string
  mealStatus: 'no_records' | 'available' | 'partial' | 'unavailable'
  mealCount: number | null
  mealList: Awaited<ReturnType<typeof readDailyMealList>>
  totals: MacroTotals | null
  targetStatus: 'available' | 'not_configured' | 'unavailable'
  targets: MacroTotals | null
  measurement: NutritionMeasurement
  whoopCycle: ReturnType<typeof latestCycle>
  cycleReview: Awaited<ReturnType<typeof readNutritionCycleReview>>
  weightTrend: { startDate: string; endDate: string; changeKg: number } | null
  weekToDate: {
    startDate: string
    endDate: string
    days: number
    mealStatus: NutritionView['mealStatus']
    loggedDays: number | null
    totals: MacroTotals | null
    targetStatus: NutritionView['targetStatus']
    targets: MacroTotals | null
  }
}

export function createSociusNutritionTool(authorize: AuthorizeContextRequest, policy: ContextToolPolicy) {
  return {
    async call(input: unknown) {
      if (!contextObject(input) || typeof input.timezone !== 'string' || Object.keys(input).length !== 1) {
        throw new CoachingContextError(400, 'Supply a named IANA timezone')
      }
      const { timezone } = input
      const readAt = new Date().toISOString()
      let window: ReturnType<typeof getZonedDateWindow>
      try {
        const date = formatUTCAsLocalDateInZone(readAt, timezone)
        window = getZonedDateWindow(date, date, timezone, 1)
      } catch {
        throw new CoachingContextError(400, 'Supply a named IANA timezone')
      }

      const { principal, db } = await authorize()
      assertVerifiedContextPrincipal(principal, policy)
      const identity = await db.auth.getUser()
      if (identity.error || identity.data.user?.id !== principal.subject) throw new CoachingContextError(401, 'Authenticated subject mismatch')
      // Calendar arithmetic operates on the athlete's date label, rather than
      // the server timezone or elapsed hours across daylight-saving changes.
      const monday = new Date(window.startDate + 'T00:00:00Z')
      const days = (monday.getUTCDay() + 6) % 7 + 1
      monday.setUTCDate(monday.getUTCDate() - days + 1)
      const weekStart = monday.toISOString().slice(0, 10)
      const offsetDate = (daysAgo: number) => {
        const date = new Date(window.startDate + 'T00:00:00Z')
        date.setUTCDate(date.getUTCDate() - daysAgo)
        return date.toISOString().slice(0, 10)
      }
      const recentWeek = getZonedDateWindow(offsetDate(6), window.startDate, timezone, 7)
      const cycleEnergy = readRecentCycleEnergy(db, principal.subject, readAt)
      const dailyRead = readOwnedMealTotals(db, principal.subject, window)
      const readWeek = async () => {
        try {
          const week = getZonedDateWindow(weekStart, window.startDate, timezone, 7)
          return await readOwnedMealTotals(db, principal.subject, week)
        } catch {
          return { status: 'unavailable', count: null, totals: null, loggedDays: null } as const
        }
      }
      const [meals, targets, weekMeals, measurement, initialMeasurement, energy, cycleReview, mealList] = await Promise.all([
        dailyRead,
        readOwnedCurrentTargets(db, principal.subject),
        days === 1 ? dailyRead : readWeek(),
        readMeasurement(db, principal.subject, window.startDate),
        readMeasurement(db, principal.subject, window.startDate, offsetDate(28)),
        cycleEnergy,
        cycleEnergy.then(energy => readNutritionCycleReview(db, principal.subject, energy, recentWeek.startUtc, timezone, readAt)),
        dailyRead.then(summary => summary.status === 'no_records' ? { complete: true, entries: [] }
          : readDailyMealList(db, principal.subject, window)),
      ])
      const current = targets.status === 'available' ? targets.targets : null
      const dailyTargets = current ? {
        protein: current.targetProtein, carbs: current.targetCarbs, fat: current.targetFat, calories: current.targetCalories,
      } : null
      const cumulative = dailyTargets ? {
        protein: dailyTargets.protein * days, carbs: dailyTargets.carbs * days,
        fat: dailyTargets.fat * days, calories: dailyTargets.calories * days,
      } : null
      const weeklyTargets = cumulative && Object.values(cumulative).every(Number.isFinite) ? cumulative : null
      const weightTrend = measurement.status === 'available' && initialMeasurement.status === 'available' &&
        measurement.measuredOn >= recentWeek.startDate &&
        Date.parse(measurement.measuredOn) - Date.parse(initialMeasurement.measuredOn) >= 14 * dayMs
        ? { startDate: initialMeasurement.measuredOn, endDate: measurement.measuredOn,
          changeKg: measurement.weightKg - initialMeasurement.weightKg } : null
      const nutrition: NutritionView = {
        date: window.startDate,
        timezone: window.timezone,
        readAt,
        mealStatus: meals.status,
        mealCount: meals.count,
        mealList,
        totals: meals.totals,
        targetStatus: targets.status,
        targets: dailyTargets,
        measurement,
        whoopCycle: latestCycle(energy, readAt),
        cycleReview,
        weightTrend,
        weekToDate: {
          startDate: weekStart, endDate: window.startDate, days,
          mealStatus: weekMeals.status, loggedDays: weekMeals.loggedDays, totals: weekMeals.totals,
          targetStatus: targets.status === 'available' && !weeklyTargets ? 'unavailable' : targets.status,
          targets: weeklyTargets,
        },
      }
      return {
        content: [{ type: 'text' as const, text: 'SociusFit nutrition refreshed.' }],
        _meta: { nutrition },
      }
    },
  }
}
