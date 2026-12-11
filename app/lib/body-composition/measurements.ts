import type { SupabaseClient } from '@supabase/supabase-js'
import { readStoredDecimal } from '../owned-nutrition-read'
import { formatUTCAsLocalDateInZone } from '../timezone-utils'
import type { BodyCompositionEntry } from './trends'

export const measurementTable = 'body_composition_measurements'
export const measurementFields = 'user_id,id,measured_on,weight_kg,body_fat_percent,created_at'
const writeFields = 'user_id,id,measured_on,weight_kg,body_fat_percent,created_at,nutrition_revision,measured_timezone,weight_input_unit'
export const measurementUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function calendarAnchor(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return null
  const iso = value + 'T00:00:00.000Z'
  const anchor = Date.parse(iso)
  return Number.isFinite(anchor) && new Date(anchor).toISOString() === iso ? anchor : null
}

export function localToday(timezone: unknown, readAt = new Date().toISOString()) {
  if (typeof timezone !== 'string' || !timezone || timezone.length > 100 || /^[+-]/.test(timezone)) return null
  try {
    return formatUTCAsLocalDateInZone(readAt, timezone)
  } catch {
    return null
  }
}

export function entryFromRow(row: unknown, owner: string): BodyCompositionEntry {
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Invalid measurement response')
  const { user_id, id, measured_on, weight_kg, body_fat_percent, created_at } = row as Record<string, unknown>
  const weightKg = readStoredDecimal(weight_kg)
  const bodyFatPercent = readStoredDecimal(body_fat_percent)
  if (user_id !== owner || typeof id !== 'string' || !measurementUuid.test(id) ||
      typeof measured_on !== 'string' || calendarAnchor(measured_on) === null ||
      typeof created_at !== 'string' || !Number.isFinite(Date.parse(created_at)) ||
      weightKg === null || weightKg < 20 || weightKg > 500 ||
      (body_fat_percent !== null && (bodyFatPercent === null || bodyFatPercent <= 0 || bodyFatPercent >= 100))) {
    throw new Error('Invalid measurement response')
  }
  return { id, measuredOn: measured_on, weightKg, bodyFatPercent, createdAt: created_at }
}

export function measurementValues({ measuredOn, weightKg, bodyFatPercent }: Record<string, unknown>) {
  if (typeof measuredOn !== 'string' || calendarAnchor(measuredOn) === null ||
      typeof weightKg !== 'number' || !Number.isFinite(weightKg) || weightKg < 20 || weightKg > 500) return null
  let canonicalFat: number | null = null
  if (bodyFatPercent !== null) {
    if (typeof bodyFatPercent !== 'number' || !Number.isFinite(bodyFatPercent)) return null
    canonicalFat = Math.round(bodyFatPercent * 100) / 100
    if (canonicalFat <= 0 || canonicalFat >= 100) return null
  }
  return {
    measured_on: measuredOn, weight_kg: Math.round(weightKg * 1000) / 1000, body_fat_percent: canonicalFat
  }
}

export type MeasurementValues = NonNullable<ReturnType<typeof measurementValues>>
export type WeightInputUnit = 'lb' | 'kg'
type Provenance = { measured_timezone?: string | null; weight_input_unit?: WeightInputUnit | null }
type MeasurementWrite = MeasurementValues & Provenance

function matches(entry: BodyCompositionEntry, fields: MeasurementValues) {
  return entry.measuredOn === fields.measured_on &&
    entry.weightKg === fields.weight_kg && entry.bodyFatPercent === fields.body_fat_percent
}

export async function readOwnedMeasurement(db: SupabaseClient, owner: string, id: string) {
  const { data, error } = await db.from(measurementTable).select(writeFields).eq('user_id', owner).eq('id', id).maybeSingle()
  if (error) throw error
  if (!data) return null
  const entry = entryFromRow(data, owner)
  const { nutrition_revision: revision, measured_timezone: timezone, weight_input_unit: weightUnit } = data
  if (entry.id !== id || typeof revision !== 'string' || !measurementUuid.test(revision) ||
      (timezone !== null && !localToday(timezone)) ||
      (weightUnit !== null && weightUnit !== 'lb' && weightUnit !== 'kg')) throw new Error('Invalid measurement revision')
  return { ...entry, revision, timezone: timezone as string | null, weightUnit: weightUnit as 'lb' | 'kg' | null }
}

type Precondition = { revision: string } | { values: MeasurementValues }
type OwnedMeasurement = NonNullable<Awaited<ReturnType<typeof readOwnedMeasurement>>>

export function matchesMeasurementWrite(entry: OwnedMeasurement, fields: MeasurementWrite, revision?: string) {
  return matches(entry, fields) && (!revision || entry.revision === revision)
    && (fields.measured_timezone === undefined || entry.timezone === fields.measured_timezone)
    && (fields.weight_input_unit === undefined || entry.weightUnit === fields.weight_input_unit)
}

export async function saveOwnedMeasurement(db: SupabaseClient, owner: string, id: string, fields: MeasurementWrite,
  expected: Precondition | null, requestRevision?: string) {
  const verifiable = (entry: OwnedMeasurement) => matchesMeasurementWrite(entry, fields, requestRevision)
  const updateFields = { ...fields, ...(requestRevision ? { nutrition_revision: requestRevision } : {}) }
  if (expected) {
    let query = db.from(measurementTable).update(updateFields).eq('user_id', owner).eq('id', id)
    if ('revision' in expected) {
      query = query.eq('nutrition_revision', expected.revision)
    } else {
      const old = expected.values
      query = query.eq('measured_on', old.measured_on).eq('weight_kg', old.weight_kg)
      query = old.body_fat_percent === null ? query.is('body_fat_percent', null) : query.eq('body_fat_percent', old.body_fat_percent)
    }
    const { data, error } = await query.select('id').maybeSingle()
    if (error) throw error
    const entry = await readOwnedMeasurement(db, owner, id)
    if (!entry) return { status: 'missing' } as const
    if (data && (data.id !== id || !verifiable(entry))) return { status: 'conflict', entry } as const
    return verifiable(entry) ? { status: 'saved', entry } as const : { status: 'conflict', entry } as const
  }

  const { error } = await db.from(measurementTable).insert({ id, ...updateFields })
  if (error && error.code !== '23505') throw error
  const entry = await readOwnedMeasurement(db, owner, id)
  if (!entry) throw new Error('Cannot verify saved measurement')
  return verifiable(entry)
    ? { status: error ? 'saved' : 'created', entry } as const
    : { status: 'conflict', entry } as const
}
