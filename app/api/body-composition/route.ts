import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createServerClient } from '@/app/lib/auth/supabase-server'
import {
  buildNutritionDays,
  type BodyCompositionEntry,
  type BodyCompositionHistory,
  type NutritionDay,
  type NutritionTarget
} from '@/app/lib/body-composition/trends'
import { readOwnedCurrentTargets, readStoredDecimal } from '@/app/lib/owned-nutrition-read'
import { readWhoopCycleEnergy } from '@/app/lib/whoop/cycle-energy'
import { formatUTCAsLocalDateInZone, getZonedDateWindow } from '@/app/lib/timezone-utils'

const TABLE = 'body_composition_measurements'
const ENTRY_FIELDS = 'user_id,id,measured_on,weight_kg,body_fat_percent,created_at'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DAY_MS = 86_400_000
const ENTRY_PAGE_SIZE = 500
const NUTRITION_ROW_LIMIT = 1000
const VALUE_FIELDS = ['measuredOn', 'weightKg', 'bodyFatPercent']
const MEASUREMENT_FIELDS = ['id', ...VALUE_FIELDS, 'timezone']

function response(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

function ownerChanged(request: Request, owner: string) {
  return request.headers.get('X-Expected-User-Id') !== owner
}

function calendarAnchor(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return null
  const iso = value + 'T00:00:00.000Z'
  const anchor = Date.parse(iso)
  return Number.isFinite(anchor) && new Date(anchor).toISOString() === iso ? anchor : null
}

function localToday(timezone: unknown) {
  if (typeof timezone !== 'string') return null
  try {
    return formatUTCAsLocalDateInZone(new Date().toISOString(), timezone)
  } catch {
    return null
  }
}

function entryFromRow(row: unknown, owner: string): BodyCompositionEntry {
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Invalid measurement response')
  const { user_id, id, measured_on, weight_kg, body_fat_percent, created_at } = row as Record<string, unknown>
  const weightKg = readStoredDecimal(weight_kg)
  const bodyFatPercent = readStoredDecimal(body_fat_percent)
  if (user_id !== owner || typeof id !== 'string' || !UUID.test(id) ||
      typeof measured_on !== 'string' || calendarAnchor(measured_on) === null ||
      typeof created_at !== 'string' || !Number.isFinite(Date.parse(created_at)) ||
      weightKg === null || weightKg < 20 || weightKg > 500 ||
      bodyFatPercent === null || bodyFatPercent <= 0 || bodyFatPercent >= 100) {
    throw new Error('Invalid measurement response')
  }
  return { id, measuredOn: measured_on, weightKg, bodyFatPercent, createdAt: created_at }
}

function exactRecord(value: unknown, fields: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  return Object.keys(record).length === fields.length && fields.every(field => Object.hasOwn(record, field))
    ? record
    : null
}

function measurementValues({ measuredOn, weightKg, bodyFatPercent }: Record<string, unknown>) {
  if (typeof measuredOn !== 'string' || calendarAnchor(measuredOn) === null ||
      typeof weightKg !== 'number' || !Number.isFinite(weightKg) || weightKg < 20 || weightKg > 500 ||
      typeof bodyFatPercent !== 'number' || !Number.isFinite(bodyFatPercent) ||
      bodyFatPercent <= 0 || bodyFatPercent >= 100) return null
  const canonicalFat = Math.round(bodyFatPercent * 100) / 100
  if (canonicalFat <= 0 || canonicalFat >= 100) return null
  return {
    measured_on: measuredOn,
    weight_kg: Math.round(weightKg * 1000) / 1000,
    body_fat_percent: canonicalFat
  }
}

type Values = NonNullable<ReturnType<typeof measurementValues>>

function measurementInput(value: unknown, correcting: boolean) {
  const record = exactRecord(value, correcting ? [...MEASUREMENT_FIELDS, 'expected'] : MEASUREMENT_FIELDS)
  if (!record || typeof record.id !== 'string' || !UUID.test(record.id)) return null
  const fields = measurementValues(record)
  const today = localToday(record.timezone)
  if (!fields || !today || fields.measured_on > today) return null
  const expectedRecord = correcting ? exactRecord(record.expected, VALUE_FIELDS) : null
  const expected = expectedRecord && measurementValues(expectedRecord)
  if (correcting && !expected) return null
  return { id: record.id.toLowerCase(), fields, expected }
}

function matches(entry: BodyCompositionEntry, fields: Values) {
  return entry.measuredOn === fields.measured_on &&
    entry.weightKg === fields.weight_kg && entry.bodyFatPercent === fields.body_fat_percent
}

async function readEntry(db: SupabaseClient, owner: string, id: string) {
  const { data, error } = await db.from(TABLE).select(ENTRY_FIELDS).eq('user_id', owner).eq('id', id).maybeSingle()
  if (error) throw error
  return data ? entryFromRow(data, owner) : null
}

async function readEntries(db: SupabaseClient, owner: string, startDate: string, endDate: string) {
  const entries: BodyCompositionEntry[] = []
  const seen = new Set<string>()
  let expectedCount: number | null = null

  do {
    const offset = entries.length
    const { data, error, count } = await db.from(TABLE).select(ENTRY_FIELDS, { count: 'exact' })
      .eq('user_id', owner).gte('measured_on', startDate).lte('measured_on', endDate)
      .order('measured_on', { ascending: false }).order('created_at', { ascending: false })
      .order('id', { ascending: false }).range(offset, offset + ENTRY_PAGE_SIZE - 1)
    if (error || !Array.isArray(data) || count === null || !Number.isSafeInteger(count) ||
        (expectedCount !== null && count !== expectedCount) || count < offset + data.length ||
        (data.length === 0 && offset < count)) throw new Error('Measurement history is unavailable')
    expectedCount = count
    for (const row of data) {
      const entry = entryFromRow(row, owner)
      if (seen.has(entry.id) || entry.measuredOn < startDate || entry.measuredOn > endDate) {
        throw new Error('Measurement history is unavailable')
      }
      seen.add(entry.id)
      entries.push(entry)
    }
  } while (entries.length < expectedCount)

  return entries
}

async function readNutritionDays(
  db: SupabaseClient,
  owner: string,
  dates: string[],
  window: ReturnType<typeof getZonedDateWindow>
): Promise<NutritionDay[]> {
  const unavailable = () => buildNutritionDays(dates, [], false)
  try {
    const { data, count, error } = await db.from('meals')
      .select('id,user_id,meal_timestamp,total_calories,needs_review', { count: 'exact' })
      .eq('user_id', owner).gte('meal_timestamp', window.startUtc).lt('meal_timestamp', window.endUtcExclusive)
      .order('meal_timestamp').order('id').limit(NUTRITION_ROW_LIMIT)
    if (error || !Array.isArray(data) || data.length > NUTRITION_ROW_LIMIT ||
        (count !== null && Number.isSafeInteger(count) && count < data.length)) return unavailable()
    const start = Date.parse(window.startUtc)
    const end = Date.parse(window.endUtcExclusive)
    const seen = new Set<string>()
    const dateSet = new Set(dates)
    const meals = []
    for (const row of data) {
      const timestamp = typeof row?.meal_timestamp === 'string' ? Date.parse(row.meal_timestamp) : NaN
      if (row?.user_id !== owner || typeof row.id !== 'string' || !row.id || seen.has(row.id) ||
          !(timestamp >= start && timestamp < end)) return unavailable()
      seen.add(row.id)
      const date = formatUTCAsLocalDateInZone(row.meal_timestamp, window.timezone)
      if (!dateSet.has(date)) return unavailable()
      meals.push({
        date,
        calories: readStoredDecimal(row.total_calories),
        needsReview: row.needs_review === true
      })
    }
    return buildNutritionDays(dates, meals, count === data.length)
  } catch {
    return unavailable()
  }
}

async function readTarget(db: SupabaseClient, owner: string): Promise<NutritionTarget> {
  const result = await readOwnedCurrentTargets(db, owner)
  return result.status === 'available'
    ? { status: 'available', calories: result.targets.targetCalories, tolerancePct: result.targets.tolerancePct }
    : { status: result.status }
}

export async function GET(request: Request) {
  try {
    const db = await createServerClient()
    const { data: { user }, error } = await db.auth.getUser()
    if (error || !user) return response({ error: 'Unauthorized' }, 401)
    if (ownerChanged(request, user.id)) return response({ error: 'Your account changed. Reload and try again.' }, 409)

    const params = new URL(request.url).searchParams
    const days = params.get('days')
    const endDate = params.get('endDate')
    const timezone = params.get('timezone')
    const today = localToday(timezone)
    const anchor = calendarAnchor(endDate)
    if (['days', 'endDate', 'timezone'].some(key => params.getAll(key).length !== 1) ||
        (days !== '30' && days !== '90') || !endDate || !timezone || !today || anchor === null || endDate > today) {
      return response({ error: 'Supply a 30- or 90-day range, a valid end date, and a named time zone.' }, 400)
    }
    const dates = Array.from({ length: Number(days) }, (_, index) =>
      new Date(anchor - (Number(days) - 1 - index) * DAY_MS).toISOString().slice(0, 10))
    let window: ReturnType<typeof getZonedDateWindow>
    try {
      window = getZonedDateWindow(dates[0], endDate, timezone, Number(days))
    } catch {
      return response({ error: 'Invalid date range for the selected time zone.' }, 400)
    }
    const [entries, nutritionDays, target, whoopEnergy] = await Promise.all([
      readEntries(db, user.id, dates[0], endDate),
      readNutritionDays(db, user.id, dates, window),
      readTarget(db, user.id),
      readWhoopCycleEnergy(db, user.id, { ...window, asOf: new Date().toISOString() })
    ])
    const history: BodyCompositionHistory = { entries, days: nutritionDays, target, whoopEnergy }
    return response(history)
  } catch {
    return response({ error: 'Measurement history is unavailable. Try again.' }, 503)
  }
}

async function writeMeasurement(request: Request, action: 'create' | 'correct') {
  try {
    const db = await createServerClient()
    const { data: { user }, error: authError } = await db.auth.getUser()
    if (authError || !user) return response({ error: 'Unauthorized' }, 401)
    if (ownerChanged(request, user.id)) return response({ error: 'Your account changed. Reload and try again.' }, 409)
    const origin = request.headers.get('Origin')
    if (origin !== null && origin !== new URL(request.url).origin) return response({ error: 'Invalid request origin.' }, 403)
    if (request.headers.get('Content-Type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
      return response({ error: 'A JSON request is required.' }, 415)
    }

    const values = measurementInput(await request.json().catch(() => null), action === 'correct')
    if (!values) {
      return response({ error: 'Enter a valid measurement date, weight, body-fat percentage, and time zone.' }, 400)
    }
    const { id, fields, expected } = values
    if (expected) {
      const { data, error } = await db.from(TABLE).update(fields).eq('user_id', user.id).eq('id', id)
        .eq('measured_on', expected.measured_on).eq('weight_kg', expected.weight_kg)
        .eq('body_fat_percent', expected.body_fat_percent)
        .select(ENTRY_FIELDS).maybeSingle()
      if (error) throw error
      if (data) return response({ entry: entryFromRow(data, user.id) })
      const entry = await readEntry(db, user.id, id)
      if (!entry) return response({ error: 'Measurement not found.' }, 404)
      if (matches(entry, fields)) return response({ entry })
      return response({ error: 'This measurement was changed. Review the current values.', entry }, 409)
    }

    const { data, error } = await db.from(TABLE).insert({ id, ...fields }).select(ENTRY_FIELDS).single()
    if (error?.code !== '23505') {
      if (error) throw error
      return response({ entry: entryFromRow(data, user.id) }, 201)
    }
    const entry = await readEntry(db, user.id, id)
    if (!entry) throw new Error('Cannot verify an existing measurement')
    return matches(entry, fields)
      ? response({ entry })
      : response({ error: 'This measurement ID is already in use.', entry }, 409)
  } catch {
    return response({ error: 'The measurement could not be saved. Try again.' }, 503)
  }
}

export const POST = (request: Request) => writeMeasurement(request, 'create')
export const PATCH = (request: Request) => writeMeasurement(request, 'correct')
