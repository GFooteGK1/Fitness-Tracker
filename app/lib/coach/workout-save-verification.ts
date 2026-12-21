import { isDeepStrictEqual as equal } from 'node:util'
import type { SupabaseClient } from '@supabase/supabase-js'
import { captureProvenance } from '../capture/contracts'
import { normalizeActivity } from '../capture/normalize'
import { activityRequestFingerprint, activityRequestKey } from './activity-request-identity'
import { contextObject } from './coaching-context'

export type WorkoutSaveOutcome = 'verified' | 'confirmed_duplicate' | 'confirmed_mismatch' | 'unverified'

const workoutFacts = ['workout_date', 'input_text', 'blocks', 'notes', 'primary_score', 'tags', 'total_duration_min', 'rpe'] as const
const canonicalColumns = ['id', 'user_id', 'capture_revision', 'capture_provenance', ...workoutFacts].join(',')

function matchesFacts(record: Record<string, unknown>, expected: Record<string, unknown>) {
  return workoutFacts.every(key => equal(record[key], expected[key]))
}

/** The tool has authenticated the owner and validated this create_workout input. */
export async function verifyWorkoutSave(db: SupabaseClient, owner: string, input: Record<string, any>): Promise<WorkoutSaveOutcome> {
  try {
    const signal = AbortSignal.timeout(2500)
    const key = activityRequestKey(input.requestId)
    const ledger = await db.from('logging_requests').select('id,user_id,request_key,fingerprint,frozen_items,entities')
      .eq('user_id', owner).eq('request_key', key).abortSignal(signal).maybeSingle()
    const request = ledger.data
    if (ledger.error || !request || request.user_id !== owner || request.request_key !== key
      || request.fingerprint !== activityRequestFingerprint('create_workout', input)) return 'unverified'

    const date = input.record.workout_date
    const normalized = normalizeActivity('workout', input.record)
    const provenance = { schemaVersion: 1, occurrence: input.provenance.occurrence,
      fields: { ...captureProvenance('workout', 'legacy_unknown').fields, ...input.provenance.fields } }
    const expected = { sourceItemId: 'activity:0', kind: 'workout', ...normalized, provenance,
      ...(input.todaySession ? { response: { todaySession: input.todaySession } } : {}),
      inputMethod: 'manual', eventAt: date, eventPrecision: 'date' }
    if (!equal(request.frozen_items, [expected])) return 'unverified'

    const child = await db.from('logging_request_items')
      .select('id,user_id,request_id,source_item_id,kind,payload,status,canonical_id,canonical_revision,receipt')
      .eq('user_id', owner).eq('request_id', request.id).abortSignal(signal).maybeSingle()
    const item = child.data
    if (child.error || !item || item.user_id !== owner || item.request_id !== request.id
      || item.source_item_id !== expected.sourceItemId || item.kind !== expected.kind
      || item.status !== 'committed' || !equal(item.payload, expected)) return 'unverified'
    const receipt = item.receipt
    if (!contextObject(receipt) || receipt.schemaVersion !== 2 || receipt.state !== 'saved'
      || receipt.userId !== owner || receipt.requestId !== request.id || receipt.requestKey !== key
      || receipt.operationId !== item.id || receipt.entityKind !== 'workout' || typeof receipt.entityId !== 'string'
      || receipt.entityId !== item.canonical_id || receipt.revision !== 1 || item.canonical_revision !== 1
      || receipt.eventPrecision !== 'date' || receipt.eventAt !== date || !equal(receipt.provenance, provenance)) return 'unverified'

    // Search by operation, including records the response might have omitted. A count
    // mismatch means PostgREST truncated the rows or could not establish coverage.
    const revisions = await db.from('activity_revisions')
      .select('user_id,operation_id,entity_kind,original_entity_id,workout_id,revision,deleted,event_at,event_precision,record,provenance', { count: 'exact' })
      .eq('user_id', owner).eq('operation_id', item.id).abortSignal(signal)
    if (revisions.error || !revisions.data?.length || revisions.count !== revisions.data.length) return 'unverified'
    // Date-only captures use a PostgreSQL DATE cast in the writing session's zone.
    // The intended day is retained independently in the receipt and both workout records.
    const ids = new Set<string>()
    const expectedFacts = { notes: null, primary_score: null, tags: [], total_duration_min: null, ...normalized.record }
    let snapshotsMatch = true
    for (const row of revisions.data) {
      const record = row.record
      if (row.user_id !== owner || row.operation_id !== item.id || row.entity_kind !== 'workout'
        || row.revision !== 1 || row.deleted !== false || row.event_precision !== 'date'
        || typeof row.event_at !== 'string' || !Number.isFinite(Date.parse(row.event_at))
        || row.event_at.slice(0, 10) !== date
        || typeof row.original_entity_id !== 'string' || row.workout_id !== row.original_entity_id
        || !contextObject(record) || record.id !== row.original_entity_id || record.user_id !== owner || record.capture_revision !== 1
        || !equal(row.provenance, provenance) || !equal(record.capture_provenance, provenance)
        || !workoutFacts.every(key => Object.hasOwn(record, key)) || ids.has(row.original_entity_id)) return 'unverified'
      ids.add(row.original_entity_id)
      snapshotsMatch &&= matchesFacts(record, expectedFacts)
        && equal(record.reported_rpe ?? null, normalized.record.reported_rpe ?? null)
    }

    const entities: unknown = request.entities
    if (!ids.has(receipt.entityId) || ids.size > 20 || !Array.isArray(entities) || entities.length !== ids.size
      || !entities.every(e => contextObject(e) && e.kind === 'workout' && typeof e.id === 'string' && ids.has(e.id))
      || new Set(entities.map(e => e.id)).size !== ids.size) return 'unverified'

    // capture_snapshot overlays the prepared record on the stored row. Read the
    // canonical first revision as well, since an input echo cannot prove persistence.
    const candidates = [...ids]
    const [workouts, claims] = await Promise.all([
      db.from('workouts').select(canonicalColumns, { count: 'exact' }).eq('user_id', owner).in('id', candidates).abortSignal(signal),
      db.from('logging_request_items').select('id,user_id,request_id,canonical_id', { count: 'exact' })
        .eq('user_id', owner).eq('kind', 'workout').in('canonical_id', candidates).abortSignal(signal),
    ])
    if (claims.error || claims.count !== 1 || claims.data?.length !== 1 || claims.data[0].id !== item.id
      || claims.data[0].user_id !== owner || claims.data[0].request_id !== request.id
      || claims.data[0].canonical_id !== receipt.entityId) return 'unverified'
    if (workouts.error || workouts.count !== ids.size || workouts.data?.length !== ids.size) return 'unverified'
    const seen = new Set<string>()
    let matching = 0
    for (const value of workouts.data) {
      const row: unknown = value
      if (!contextObject(row) || typeof row.id !== 'string' || !ids.has(row.id) || seen.has(row.id)
        || row.user_id !== owner || row.capture_revision !== 1 || !equal(row.capture_provenance, provenance)
        || !workoutFacts.every(key => Object.hasOwn(row, key))) return 'unverified'
      seen.add(row.id)
      if (matchesFacts(row, expectedFacts)) matching++
    }
    if (ids.size === 1 && !matching) return 'confirmed_mismatch'
    if (!snapshotsMatch || matching !== ids.size) return 'unverified'
    return ids.size === 1 ? 'verified' : 'confirmed_duplicate'
  } catch {
    // A transport error can arrive after commit. No exception establishes a failed save.
    return 'unverified'
  }
}
