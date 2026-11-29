import { createHash, timingSafeEqual } from 'node:crypto'
import { createServiceRoleClient } from '../auth/supabase-server'

const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i
const outcomes = ['verified', 'confirmed_duplicate', 'confirmed_mismatch', 'unverified'] as const
const statuses = ['completed', 'unconfirmed', 'rejected'] as const

export type WorkoutOutcome = typeof outcomes[number]
export type WorkoutRequestStatus = typeof statuses[number]
export type WorkoutOutcomeScope = { owner: string; environment: 'controlled' | 'production' }
export interface WorkoutOutcomeObservation {
  operationId: string
  attemptId: string
  outcome: WorkoutOutcome
  requestStatus: WorkoutRequestStatus
  elapsedMs: number
  observedAt: string
}

interface JournalResponse { data: unknown; error: unknown; status?: number }
type JournalRequest = PromiseLike<JournalResponse> & {
  abortSignal?(signal: AbortSignal): PromiseLike<JournalResponse>
}

export interface WorkoutOutcomeDb {
  rpc(name: string, args: Record<string, unknown>): JournalRequest
}

async function boundedRpc(client: WorkoutOutcomeDb, name: string, args: Record<string, unknown>,
  timeoutMs: number): Promise<JournalResponse> {
  const controller = new AbortController()
  const transportFailure = { data: null, error: true, status: 0 }
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<JournalResponse>(resolve => {
    timer = setTimeout(() => { controller.abort(); resolve(transportFailure) }, timeoutMs)
  })
  try {
    const request = client.rpc(name, args)
    return await Promise.race([request.abortSignal?.(controller.signal) ?? request, deadline])
  } catch {
    return transportFailure
  } finally {
    clearTimeout(timer)
  }
}

function configuredScope(): WorkoutOutcomeScope | null {
  const owner = process.env.SOCIUS_WORKOUT_OUTCOME_OWNER_ID
  const environment = process.env.SOCIUS_WORKOUT_OUTCOME_ENVIRONMENT
  if (!owner || !uuid.test(owner) || (environment !== 'production' && environment !== 'controlled')) return null
  if ((environment === 'production') !== (process.env.VERCEL_ENV === 'production')) return null
  return { owner: owner.toLowerCase(), environment }
}

/** The caller has already matched the verified principal to the authenticated database user. */
export function workoutOutcomeScope(owner: string): WorkoutOutcomeScope | null {
  const scope = configuredScope()
  return scope?.owner === owner.toLowerCase() ? scope : null
}

const validCursor = (value: unknown): value is string =>
  typeof value === 'string' && /^(0|[1-9]\d{0,18})$/.test(value) && BigInt(value) <= BigInt('9223372036854775807')

/** Keep telemetry failure out of the canonical workout response. A lost acknowledgement
 * can only be retried with this exact observation, including the original attemptId. */
export async function appendWorkoutOutcome(scope: WorkoutOutcomeScope, observation: WorkoutOutcomeObservation,
  db?: WorkoutOutcomeDb): Promise<boolean> {
  const active = workoutOutcomeScope(scope.owner)
  if (!active || active.environment !== scope.environment) return false
  try {
    const client = db ?? createServiceRoleClient()
    const args = {
      p_owner: active.owner, p_environment: active.environment,
      p_operation_id: observation.operationId, p_attempt_id: observation.attemptId,
      p_outcome: observation.outcome, p_request_status: observation.requestStatus,
      p_elapsed_ms: observation.elapsedMs, p_observed_at: observation.observedAt,
    }
    // PostgREST returns status 0 on failed transport. A gateway can also lose the
    // upstream response after the append commits. Reuse every original field once.
    let result = await boundedRpc(client, 'append_workout_save_outcome', args, 1250)
    if (result.error && [0, 502, 503, 504].includes(result.status ?? -1)) {
      result = await boundedRpc(client, 'append_workout_save_outcome', args, 1250)
    }
    return !result.error && validCursor(result.data) && result.data !== '0'
  } catch {
    return false
  }
}

function replayAuthorized(request: Request): boolean {
  const token = process.env.SOCIUS_WORKOUT_OUTCOME_REPLAY_TOKEN
  if (!token || !/^[A-Za-z0-9_-]{32,256}$/.test(token)) return false
  const supplied = request.headers.get('authorization') ?? ''
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(supplied), digest('Bearer ' + token))
}

function respond(body: unknown, status: number): Response {
  return Response.json(body, { status, headers: {
    'Cache-Control': 'private, no-store', Vary: 'Authorization', 'Referrer-Policy': 'no-referrer',
  } })
}

function projectEvent(raw: unknown, scope: WorkoutOutcomeScope, previousCursor: string) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid journal event')
  const row = raw as Record<string, unknown>
  if (!validCursor(row.event_cursor) || BigInt(row.event_cursor) !== BigInt(previousCursor) + BigInt(1)
    || typeof row.reference !== 'string' || !uuid.test(row.reference)
    || typeof row.attempt_id !== 'string' || !uuid.test(row.attempt_id)
    || !outcomes.some(outcome => outcome === row.outcome) || !statuses.some(status => status === row.request_status)
    || typeof row.elapsed_ms !== 'number' || !Number.isFinite(row.elapsed_ms) || row.elapsed_ms < 0
    || typeof row.observed_at !== 'string' || !Number.isFinite(Date.parse(row.observed_at))) {
    throw new Error('Invalid journal event')
  }
  // Construct the payload from the allowlist even if the source database later gains fields.
  return { cursor: row.event_cursor, event: {
    environment: scope.environment, workflow: 'workout_logging', reference: row.reference,
    attempt_id: row.attempt_id, outcome: row.outcome, request_status: row.request_status,
    elapsed_ms: row.elapsed_ms, observed_at: new Date(row.observed_at).toISOString(),
  } }
}

export async function readWorkoutOutcomes(request: Request, db?: WorkoutOutcomeDb): Promise<Response> {
  const scope = configuredScope()
  if (!scope) return respond({ error: 'Replay is disabled' }, 404)
  if (!replayAuthorized(request)) return respond({ error: 'Replay authorization required' }, 401)
  const { searchParams, protocol } = new URL(request.url)
  if (protocol !== 'https:') return respond({ error: 'HTTPS required' }, 400)
  const after = searchParams.get('after') ?? '0'
  const limit = searchParams.get('limit') ?? '50'
  if ([...searchParams.keys()].some(key => key !== 'after' && key !== 'limit')
    || searchParams.getAll('after').length > 1 || searchParams.getAll('limit').length > 1
    || !validCursor(after) || !/^(?:[1-9]\d?|100)$/.test(limit)) return respond({ error: 'Invalid replay page' }, 400)
  try {
    const { data, error } = await boundedRpc(db ?? createServiceRoleClient(), 'read_workout_save_outcomes', {
      p_owner: scope.owner, p_environment: scope.environment, p_after: after, p_limit: Number(limit),
    }, 3000)
    if (error || !Array.isArray(data) || data.length > Number(limit)) throw new Error('Invalid journal page')
    const events = []
    let cursor = after
    for (const row of data) {
      const projected = projectEvent(row, scope, cursor)
      cursor = projected.cursor
      events.push(projected.event)
    }
    return respond({ events, next_cursor: cursor }, 200)
  } catch {
    return respond({ error: 'Replay is unavailable' }, 503)
  }
}