import { NextResponse } from 'next/server'
import { readOwnedCurrentTargets } from '@/app/lib/owned-nutrition-read'
import { createServerClient } from '@/app/lib/auth/supabase-server'
import { calendarAnchor, localToday, measurementUuid, measurementValues, saveOwnedMeasurement, type WeightInputUnit } from '@/app/lib/body-composition/measurements'
import { readNutritionTrends, trendsWindow, type TrendsRequest } from '@/app/lib/body-composition/read-trends'

const VALUE_FIELDS = ['measuredOn', 'weightKg', 'bodyFatPercent']
const MEASUREMENT_FIELDS = ['id', ...VALUE_FIELDS, 'timezone']

function response(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

function ownerChanged(request: Request, owner: string) {
  return request.headers.get('X-Expected-User-Id') !== owner
}

function exactRecord(value: unknown, fields: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  return Object.keys(record).length === fields.length && fields.every(field => Object.hasOwn(record, field))
    ? record
    : null
}

function measurementInput(value: unknown, correcting: boolean) {
  const required = correcting ? [...MEASUREMENT_FIELDS, 'expected'] : MEASUREMENT_FIELDS
  const record = exactRecord(value, required) ?? exactRecord(value, [...required, 'weightUnit'])
  if (!record || typeof record.id !== 'string' || !measurementUuid.test(record.id)) return null
  const fields = measurementValues(record)
  const today = localToday(record.timezone)
  if (!fields || !today || fields.measured_on > today) return null
  const expectedRecord = correcting ? exactRecord(record.expected, VALUE_FIELDS) : null
  const expected = expectedRecord && measurementValues(expectedRecord)
  if (correcting && !expected) return null
  // The web form still requires body fat for new entries. Let it correct
  // existing weight-only plugin entries without inventing a percentage.
  if (fields.body_fat_percent === null && expected?.body_fat_percent !== null) return null
  const weightUnit = record.weightUnit
  if (weightUnit !== undefined && weightUnit !== 'lb' && weightUnit !== 'kg') return null
  return {
    id: record.id.toLowerCase(), expected,
    fields: {
      ...fields,
      ...(!expected || expected.measured_on !== fields.measured_on ? { measured_timezone: record.timezone as string } : {}),
      ...(!expected || expected.weight_kg !== fields.weight_kg ? { weight_input_unit: weightUnit as WeightInputUnit ?? null } : {})
    }
  }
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
    const readAt = new Date().toISOString()
    const today = localToday(timezone, readAt)
    const anchor = calendarAnchor(endDate)
    if (['days', 'endDate', 'timezone'].some(key => params.getAll(key).length !== 1) ||
        (days !== '30' && days !== '90') || !endDate || !timezone || !today || anchor === null || endDate > today) {
      return response({ error: 'Supply a 30- or 90-day range, a valid end date, and a named time zone.' }, 400)
    }
    const input: TrendsRequest = { days: days === '30' ? 30 : 90, endDate, timezone }
    let window: ReturnType<typeof trendsWindow>
    try { window = trendsWindow(input, readAt) } catch {
      return response({ error: 'Invalid date range for the selected time zone.' }, 400)
    }
    const [history, current] = await Promise.all([
      readNutritionTrends(db, user.id, window, readAt),
      readOwnedCurrentTargets(db, user.id),
    ])
    const target = current.status === 'available'
      ? { status: 'available', calories: current.targets.targetCalories, tolerancePct: current.targets.tolerancePct }
      : { status: current.status }
    return response({ ...history, target })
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
      return response({ error: 'Check the measurement date, weight, body fat, and time zone.' }, 400)
    }
    const { id, fields, expected } = values
    const saved = await saveOwnedMeasurement(db, user.id, id, fields, expected ? { values: expected } : null)
    if (saved.status === 'missing') return response({ error: 'Measurement not found.' }, 404)
    const { id: entryId, measuredOn, weightKg, bodyFatPercent, createdAt } = saved.entry
    const entry = { id: entryId, measuredOn, weightKg, bodyFatPercent, createdAt }
    if (saved.status === 'conflict') {
      return response({ error: expected ? 'This measurement was changed. Review the current values.'
        : 'This measurement ID is already in use.', entry }, 409)
    }
    return response({ entry }, saved.status === 'created' ? 201 : 200)
  } catch {
    return response({ error: 'The measurement could not be saved. Try again.' }, 503)
  }
}

export const POST = (request: Request) => writeMeasurement(request, 'create')
export const PATCH = (request: Request) => writeMeasurement(request, 'correct')
