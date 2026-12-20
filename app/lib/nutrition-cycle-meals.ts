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
  estimated: boolean
}

const unavailable = { rows: [] as Meal[], count: null as number | null, complete: false, latestSavedChangeAt: null as string | null }

// Corrections keep their meal ID. Never infer duplicates from similar times or foods.
function currentMeals(rows: Meal[]) {
  const groups = new Map<string, Meal[]>()
  for (const row of rows) {
    const group = groups.get(row.entityId) ?? []
    group.push(row)
    groups.set(row.entityId, group)
  }
  return [...groups.values()].flatMap(group => {
    if (group.length === 1) return group
    const highest = Math.max(...group.map(row => row.revision ?? 0))
    const candidates = group.some(row => row.revision === null)
      ? group : group.filter(row => row.revision === highest)
    const first = candidates[0]
    // Ambiguous corrections must not displace unrelated valid meals.
    return candidates.every(row => JSON.stringify(row) === JSON.stringify(first)) ? [first] : []
  }).sort((a, b) => Date.parse(a.storedAt) - Date.parse(b.storedAt))
}

export async function readNutritionCycleMeals(db: SupabaseClient, owner: string,
  window: { startUtc: string; endUtcExclusive: string; timezone: string }, readAt: string,
  mode: 'standard' | 'plugin-trends' = 'standard') {
  const start = parseWhoopProviderInstant(window.startUtc)
  const end = parseWhoopProviderInstant(window.endUtcExclusive)
  const now = parseWhoopProviderInstant(readAt)
  if (!start || !end || !now) return unavailable
  try {
    const query = () => db.from('meals').select(columns, { count: 'exact' })
      .eq('user_id', owner).gte('meal_timestamp', window.startUtc).lt('meal_timestamp', window.endUtcExclusive)
      .order('meal_timestamp').order('id')
    const { data, count, error } = await query().limit(limit)
    if (error || !Array.isArray(data) || data.length > limit) return unavailable
    const total = Number.isSafeInteger(count) ? count : null
    if (total !== null && total < data.length) return unavailable
    if (mode === 'plugin-trends' && total !== null && data.length === limit) {
      // Bound the number of owner reads even if the count or page size changes.
      // A truncated response is explicitly partial below.
      for (let pageNumber = 2; pageNumber <= 10 && data.length < total; pageNumber++) {
        const page = await query().range(data.length, data.length + limit - 1)
        if (page.error || page.count !== total || !page.data?.length || page.data.length > limit ||
            data.length + page.data.length > total) break
        data.push(...page.data)
      }
    }
    const rows: Meal[] = []
    const ids = new Set<string>()
    let latestSavedChangeAt: string | null = null
    for (const row of data) {
      const at = parseWhoopProviderInstant(row?.meal_timestamp)
      if (row?.user_id !== owner || typeof row.id !== 'string' || !row.id || (mode === 'standard' && ids.has(row.id))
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
        estimated: row.capture_provenance?.fields?.macros?.origin === 'model_estimated',
      })
    }
    const current = ids.size === rows.length ? rows : currentMeals(rows)
    return { rows: current, count: total, complete: total === current.length, latestSavedChangeAt }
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
    if (energy.status !== 'available' || cycle.status !== 'closed' || cycle.overlapsPriorCycle ||
        !start || !end || cycle.estimatedKcal === null ||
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
