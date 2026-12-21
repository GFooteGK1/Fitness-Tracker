import type { SupabaseClient } from '@supabase/supabase-js'
import { readStoredDecimal } from '../owned-nutrition-read'
import { parseWhoopProviderInstant, isWhoopProviderOffset } from './provider-timing'

const fields = 'user_id,cycle_id,kilojoules,provider_interval_start,provider_interval_end,provider_timezone_offset,provider_updated_at,provider_score_state,timing_mapping_version'
const maxRows = 256

export type WhoopEnergyCycle = {
  cycleId: string
  startAt: string
  endAt: string | null
  providerOffset: string
  providerUpdatedAt: string
  status: 'closed' | 'open_at_update' | 'missing_energy' | 'outside_period'
  kilojoules: number | null
  estimatedKcal: number | null
  overlapsPriorCycle?: true
}

export type WhoopCycleEnergy = {
  source: 'WHOOP'
  status: 'available' | 'no_records' | 'partial' | 'unavailable'
  windowStartAt: string
  windowEndAt: string
  observedCycles: number | null
  scoredClosedCycles: number
  deviceCoverage: 'unknown'
  intakeAlignment: 'unverified'
  cycles: WhoopEnergyCycle[]
}

type EnergyWindow = { startUtc: string; endUtcExclusive: string; asOf: string; checkLeadingOverlap?: boolean }

export async function readWhoopCycleEnergy(db: SupabaseClient, owner: string, window: EnergyWindow): Promise<WhoopCycleEnergy> {
  const result: WhoopCycleEnergy = {
    source: 'WHOOP', status: 'unavailable', windowStartAt: window.startUtc, windowEndAt: window.endUtcExclusive,
    observedCycles: null, scoredClosedCycles: 0, deviceCoverage: 'unknown', intakeAlignment: 'unverified', cycles: [],
  }
  const start = parseWhoopProviderInstant(window.startUtc)
  const end = parseWhoopProviderInstant(window.endUtcExclusive)
  const asOf = parseWhoopProviderInstant(window.asOf)
  if (!start || !end || !asOf || start.us >= end.us || start.us > asOf.us) return result

  try {
    const query = db.from('whoop_cycles').select(fields, { count: 'exact' }).eq('user_id', owner)
    // For chart consistency include bounded intervals crossing the left edge for conflict
    // detection only. Never return their identifiers, calories or dates in this window.
    const within = window.checkLeadingOverlap
      ? query.or('provider_interval_start.gte.' + start.raw + ',provider_interval_end.gt.' + start.raw)
      : query.gte('provider_interval_start', window.startUtc)
    const { data, error, count } = await within.lt('provider_interval_start', window.endUtcExclusive)
      .order('provider_interval_start').order('cycle_id').limit(maxRows)
    if (error || !Array.isArray(data) || data.length > maxRows ||
        data.some(row => row?.user_id !== owner) || (count !== null && count < data.length)) return result

    const cycles: WhoopEnergyCycle[] = []
    const seen = new Set<string>()
    let invalid = false
    let leadingEnd = start.us
    let leadingCount = 0
    for (const row of data) {
      const cycleId = typeof row.cycle_id === 'number' && Number.isSafeInteger(row.cycle_id)
        ? String(row.cycle_id) : row.cycle_id
      const cycleStart = parseWhoopProviderInstant(row.provider_interval_start)
      const cycleEnd = parseWhoopProviderInstant(row.provider_interval_end)
      const updated = parseWhoopProviderInstant(row.provider_updated_at)
      if (typeof cycleId !== 'string' || !/^-?[1-9]\d{0,18}$/.test(cycleId) || seen.has(cycleId)) return result
      seen.add(cycleId)
      if (row.timing_mapping_version !== 'whoop_timing_owner_v1' || !isWhoopProviderOffset(row.provider_timezone_offset) ||
          !cycleStart || !updated || cycleStart.us >= end.us || cycleStart.us > asOf.us ||
          updated.us > asOf.us || updated.us < cycleStart.us ||
          (row.provider_interval_end !== null && (!cycleEnd || cycleEnd.us <= cycleStart.us || cycleEnd.us > asOf.us))) {
        invalid = true
        continue
      }

      if (cycleStart.us < start.us) {
        if (!window.checkLeadingOverlap || !cycleEnd || cycleEnd.us <= start.us) invalid = true
        else {
          leadingCount++
          if (cycleEnd.us > leadingEnd) leadingEnd = cycleEnd.us
        }
        continue
      }
      const raw = readStoredDecimal(row.kilojoules)
      const usable = row.provider_score_state === 'SCORED' && raw !== null && raw >= 0
      const outside = cycleEnd ? cycleEnd.us > end.us : asOf.us >= end.us
      const status = outside ? 'outside_period' : !usable ? 'missing_energy' : cycleEnd ? 'closed' : 'open_at_update'
      const kilojoules = usable && !outside ? raw : null
      cycles.push({
        cycleId, startAt: cycleStart.raw, endAt: cycleEnd?.raw ?? null, providerOffset: row.provider_timezone_offset,
        providerUpdatedAt: updated.raw, status, kilojoules, estimatedKcal: kilojoules === null ? null : kilojoules / 4.184,
      })
    }
    if (leadingEnd > start.us) {
      for (const cycle of cycles) {
        if (cycle.endAt && parseWhoopProviderInstant(cycle.startAt)!.us < leadingEnd) cycle.overlapsPriorCycle = true
      }
    }
    return {
      ...result,
      status: invalid || count !== data.length ? 'partial' : cycles.length ? 'available' : 'no_records',
      observedCycles: count === null ? null : count - leadingCount,
      scoredClosedCycles: cycles.filter(cycle => cycle.status === 'closed').length,
      cycles,
    }
  } catch {
    return result
  }
}
