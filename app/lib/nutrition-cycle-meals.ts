import type { SupabaseClient } from '@supabase/supabase-js'
import { hasBoundEatingTime } from './capture/meal-eating-time'
import { readStoredDecimal } from './owned-nutrition-read'
import { formatUTCAsLocalDateInZone } from './timezone-utils'
import type { WhoopCycleEnergy } from './whoop/cycle-energy'
import { parseWhoopProviderInstant } from './whoop/provider-timing'

const limit = 1000
const columns = 'id,user_id,meal_timestamp,total_calories,needs_review,capture_revision,capture_provenance,capture_input_method,entry_method,created_at,captured_at,updated_at'

type Meal = {
  entityId: string
  revision: number | null
  date: string
  storedAt: string
  eatenAt: string | null
  savedAt: string | null
  calories: number | null
  needsReview: boolean
}

const unavailable = { rows: [] as Meal[], count: null as number | null, complete: false, latestSavedChangeAt: null as string | null }

export async function readNutritionCycleMeals(db: SupabaseClient, owner: string,
  window: { startUtc: string; endUtcExclusive: string; timezone: string }, readAt: string) {
  const start = parseWhoopProviderInstant(window.startUtc)
  const end = parseWhoopProviderInstant(window.endUtcExclusive)
  const now = parseWhoopProviderInstant(readAt)
  if (!start || !end || !now) return unavailable
  try {
    const { data, count, error } = await db.from('meals').select(columns, { count: 'exact' })
      .eq('user_id', owner).gte('meal_timestamp', window.startUtc).lt('meal_timestamp', window.endUtcExclusive)
      .order('meal_timestamp').order('id').limit(limit)
    if (error || !Array.isArray(data) || data.length > limit) return unavailable
    const total = Number.isSafeInteger(count) ? count : null
    if (total !== null && total < data.length) return unavailable
    const rows: Meal[] = []
    const ids = new Set<string>()
    let latestSavedChangeAt: string | null = null
    for (const row of data) {
      const at = parseWhoopProviderInstant(row?.meal_timestamp)
      if (row?.user_id !== owner || typeof row.id !== 'string' || !row.id || ids.has(row.id)
        || !at || at.us < start.us || at.us >= end.us) return unavailable
      ids.add(row.id)
      const changed = parseWhoopProviderInstant(row.updated_at) ?? parseWhoopProviderInstant(row.captured_at)
        ?? parseWhoopProviderInstant(row.created_at)
      if (changed && changed.us <= now.us && (!latestSavedChangeAt || changed.us > parseWhoopProviderInstant(latestSavedChangeAt)!.us)) {
        latestSavedChangeAt = changed.raw
      }
      const saved = parseWhoopProviderInstant(row.created_at) ?? parseWhoopProviderInstant(row.captured_at)
      rows.push({
        entityId: row.id, revision: Number.isSafeInteger(row.capture_revision) && row.capture_revision > 0 ? row.capture_revision : null,
        date: formatUTCAsLocalDateInZone(at.raw, window.timezone), storedAt: at.raw,
        eatenAt: at.us <= now.us && (!saved || at.us <= saved.us || changed && at.us <= changed.us) &&
          row.capture_input_method === 'manual' && row.entry_method !== 'quick_log' &&
          hasBoundEatingTime(row.capture_provenance, at.raw) ? at.raw : null,
        savedAt: saved?.raw ?? null, calories: readStoredDecimal(row.total_calories), needsReview: row.needs_review !== false,
      })
    }
    return { rows, count: total, complete: total === rows.length, latestSavedChangeAt }
  } catch {
    return unavailable
  }
}

type Intake = {
  status: 'available' | 'partial' | 'no_records' | 'unavailable'
  kcal: number | null
  mealCount: number
  uncertainRows: number
}

export function pairNutritionCycles(energy: WhoopCycleEnergy, meals: Awaited<ReturnType<typeof readNutritionCycleMeals>>, timezone: string) {
  const timed = energy.cycles.map(cycle => ({ cycle, start: parseWhoopProviderInstant(cycle.startAt),
    end: parseWhoopProviderInstant(cycle.endAt) }))
  return timed.flatMap(({ cycle, start, end }) => {
    if (energy.status !== 'available' || cycle.status !== 'closed' || !start || !end || cycle.estimatedKcal === null ||
        timed.some(item => item.cycle !== cycle && item.start && item.start.us < end.us &&
          (!item.end || item.end.us > start.us))) return []
    const firstDate = formatUTCAsLocalDateInZone(start.raw, timezone)
    // An interval ending at midnight does not touch the following local day.
    const lastMs = (end.us - BigInt(1)) / BigInt(1000)
    const lastDate = formatUTCAsLocalDateInZone(new Date(Number(lastMs)).toISOString(), timezone)
    let mealCount = 0, kcal = 0, uncertainRows = 0
    const mealIds: string[] = []
    for (const row of meals.rows) {
      const eaten = parseWhoopProviderInstant(row.eatenAt)
      if (!eaten) {
        if (row.date >= firstDate && row.date <= lastDate) uncertainRows++
        continue
      }
      if (eaten.us < start.us || eaten.us >= end.us) continue
      if (row.needsReview || row.calories === null || row.calories < 0) {
        uncertainRows++
        continue
      }
      mealCount++
      kcal += row.calories
      mealIds.push(row.entityId)
    }
    const status: Intake['status'] = !Number.isFinite(kcal) || !meals.complete && !meals.rows.length ? 'unavailable'
      : !meals.complete || uncertainRows > 0 ? 'partial' : mealCount ? 'available' : 'no_records'
    const loggedIntake: Intake = { status, kcal: status !== 'unavailable' && mealCount ? kcal : null, mealCount, uncertainRows }
    return [{ cycleId: cycle.cycleId, startAt: cycle.startAt, endAt: end.raw, providerUpdatedAt: cycle.providerUpdatedAt,
      kilojoules: cycle.kilojoules, estimatedKcal: cycle.estimatedKcal, loggedIntake, mealIds }]
  })
}
