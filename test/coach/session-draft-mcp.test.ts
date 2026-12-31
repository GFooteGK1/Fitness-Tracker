import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { CoachingOAuthConfig } from '../../app/lib/auth/coaching-oauth'
import { handleCoachingMcp, type CoachingMcpDependencies } from '../../app/lib/coach/coaching-mcp-http'
import { COACHING_CONTEXT_MAX_CHARACTERS } from '../../app/lib/coach/coaching-context'
import { readActivePlanSafety } from '../../app/lib/coach/coaching-decision-context-server'
import { recommendationScope } from '../../app/lib/recommendations/context'
import { coachingDecisionRows } from '../fixtures/coaching-decision-record'
import { contextClient, contextRows, type ContextRows } from '../fixtures/coaching-context'
import { scoredRows } from '../fixtures/whoop-context'
import { intent } from '../fixtures/personalized-coaching/intent'
import { workSnapshot } from '../fixtures/coach-performed-work'
import { reviewedRollingWeek } from '../fixtures/reviewed-rolling-week'

const owner = '10000000-0000-4000-8000-000000000001'
const other = '10000000-0000-4000-8000-000000000002'
const clock = '2026-10-19T00:13:53.447Z'
const tzOffset = 360
const localDate = '2026-10-18'
const checkInRevision = '10000000-0000-4000-8000-000000000007'
const draftResource = 'ui://socius/session-draft-v5.html'
const prepareName = 'prepare_today_session_draft'
const showName = 'show_today_session_draft'
const saveName = 'save_today_session_draft'
const version = 'today-session-draft-v4'
const firstWorkout = '10000000-0000-4000-8000-000000000021'
const latestWorkout = '10000000-0000-4000-8000-000000000022'
const outsideWorkout = '10000000-0000-4000-8000-000000000023'
const nextWorkout = '10000000-0000-4000-8000-000000000024'
const config: CoachingOAuthConfig = {
  origin: 'https://socius.synthetic.invalid',
  supabaseUrl: 'https://auth.synthetic.invalid',
  issuer: 'https://auth.synthetic.invalid/auth/v1',
  resource: 'https://socius.synthetic.invalid/api/mcp',
  clientId: '20000000-0000-4000-8000-000000000001',
  publicKey: 'sb_publishable_synthetic',
  redirectUri: 'https://chatgpt.com/connector/oauth/synthetic-callback',
  resourceMetadataUrl: 'https://socius.synthetic.invalid/.well-known/oauth-protected-resource/api/mcp',
}

function workout(id: string, date: string) {
  return {
    ...structuredClone(workSnapshot().workouts[0]), id, workout_date: date, execution_status: 'completed',
    created_at: `${date}T10:00:00.000Z`, updated_at: `${date}T10:00:00.000Z`,
    notes: 'private workout narrative', input_text: 'private workout attachment',
  }
}

function seedRows(): ContextRows {
  const rows = contextRows()
  rows.coach_daily_checkins = [{ local_date: localDate, stress: 'usual', fatigue: 'usual', sleep: 'usual', soreness: 'usual', motivation: 'usual' }]
  rows.workouts = [
    workout(outsideWorkout, '2026-09-20'), workout(firstWorkout, '2026-09-21'), workout(latestWorkout, '2026-10-17'),
    // This source was recorded before the cutoff. Only the workout date excludes it.
    { ...workout(nextWorkout, '2026-10-19'), created_at: '2026-10-18T21:00:00.000Z', updated_at: '2026-10-18T21:00:00.000Z' },
  ]
  return rows
}

function seedRoutineReviewNotice(rows: ContextRows) {
  vi.stubEnv('RECOMMENDATIONS_ENABLED', 'true')
  const scope = recommendationScope(tzOffset)
  rows.recommendation_refresh_state = [{
    user_id: owner,
    source_revision: 3, response_revision: 0, processed_source_revision: 3, processed_response_revision: 0,
    current_recommendation_id: 'routine-review', last_error: null, next_due_at: null,
    processed_context: { activePlanId: 'accepted-one', intentMemoryId: 'memory-training_intent', intentVersion: 1,
      runtimeFingerprint: scope.runtimeFingerprint, localDate: scope.localDate, timezoneOffset: scope.tzOffset },
  }]
  rows.recommendations = [{
    id: 'routine-review', user_id: owner, local_date: localDate, timezone_offset: tzOffset, plan_version_id: 'accepted-one',
    intent_memory_id: 'memory-training_intent', intent_version: 1, source_revision: 3, response_revision: 0,
    lifecycle: 'active', valid_until: '2026-10-19T05:00:00.000Z', runtime_fingerprint: scope.runtimeFingerprint,
    scope_key: 'review:weekly-review-one', evidence_fingerprint: 'current', rule_id: 'accepted_plan.review',
    policy_version: 'bounded-actions-1', decision: { schemaVersion: 1, kind: 'action', ruleId: 'accepted_plan.review',
      policyVersion: 'bounded-actions-1', sourceRevision: 3, responseRevision: 0, title: 'Review your plan before training',
      reason: 'The evidence behind this weekly review changed.', reasonCodes: ['review_source_changed'], destination: { type: 'review' } },
  }]
}

function seedCanonicalReview(rows: ContextRows, action: 'continue' | 'pause_review' | 'recover', createdAt = '2026-10-16T12:00:00.000Z') {
  const { review } = coachingDecisionRows(owner)
  const setupKeys = ['primary_goal', 'training_schedule', 'available_equipment', 'training_constraints']
  const memories = Object.fromEntries(rows.coach_memories.filter(row => setupKeys.includes(String(row.memory_key))).map(row => [row.memory_key, {
    memoryId: row.id, memoryVersion: row.version, currentAtRead: true, content: row.content,
    lifecycle: { status: 'confirmed', effectiveFrom: null, effectiveUntil: null, reviewAfter: null },
  }]))
  const presentation = action === 'continue' ? 'same_track' : 'safety'
  const evidence = action === 'continue' ? 'sufficient' : 'safety_override'
  rows.coach_weekly_reviews = [{ ...review, program_id: 'program-one', base_plan_version_id: 'accepted-one',
    action, presentation_class: presentation, evidence_status: evidence, created_at: createdAt,
    rationale: { ...review.rationale, contextRevision: 2, setupMemoryBindings: { schemaVersion: 1, memories },
      planningDecision: { ...review.rationale.planningDecision, action, presentationClass: presentation, evidenceStatus: evidence },
    }, evidence_snapshot: { schemaVersion: 1, missing: [] },
  }]
}

function carriedWeek() {
  const rows = seedRows()
  const { plan, intent } = reviewedRollingWeek('2026-10-12')
  rows.training_programs[0].user_id = owner
  Object.assign(rows.training_plan_versions[0], {
    user_id: owner, intent, plan_mode: 'rolling_weekly', window_start: plan.windowStart, window_end: plan.windowEnd,
    input_snapshot: { reviewedExecutionStorage: 'reviewed_execution_slots_v1' },
  })
  rows.coach_effective_prescribed_sessions = plan.scheduledSessions.map((session, index) => ({
    id: `canonical-${index}`, user_id: owner, program_id: 'program-one', plan_version_id: 'accepted-one',
    execution_plan_version_id: index === 0 ? 'earlier-execution' : 'accepted-one',
    week_number: 1, session_index: index + 1, scheduled_date: session.scheduledDate,
    prescription: session.prescription, status: 'planned', completed_workout_id: null,
    completion_contract_version: null, has_reports: index === 0,
  }))
  const slot = rows.coach_effective_prescribed_sessions[0]
  const report = {
    id: 'private-carried-checkin', user_id: owner, program_id: 'program-one', plan_version_id: slot.execution_plan_version_id,
    prescribed_session_id: slot.id, checkin_type: 'session', occurred_at: `${slot.scheduled_date}T12:00:00.000Z`,
    created_at: '2026-10-17T18:00:00.000Z', 'responses->>pain': 'concerning',
    responses: { outcome: 'stopped_early', sessionRpe: 7, energy: 'okay', pain: 'concerning', note: 'private carried feedback' },
  }
  return { rows, report }
}

function seedConcerningFeedback(rows: ContextRows, recordedAt: string) {
  rows.coach_checkins = [{ id: 'session-feedback-one', user_id: owner, program_id: 'program-one', plan_version_id: 'accepted-one',
    prescribed_session_id: 'past-session-one', checkin_type: 'session', occurred_at: '2026-10-15T12:00:00.000Z', created_at: recordedAt,
    'responses->>pain': 'concerning', responses: { outcome: 'stopped_early', sessionRpe: 7, energy: 'okay', pain: 'concerning', note: null } }]
}

async function connect({ subject = owner, rows = seedRows(), failTable, onSafetyFeedbackRead, storeDrafts = false,
  loseDraftReceipt = false, beforeDraftWrite, afterDraftWrite, onStoredDraftRead }: {
  subject?: string; rows?: ContextRows; failTable?: string; onSafetyFeedbackRead?: () => void; storeDrafts?: boolean
  loseDraftReceipt?: boolean; beforeDraftWrite?: () => void; afterDraftWrite?: () => void; onStoredDraftRead?: () => void
} = {}) {
  for (const records of Object.values(rows)) for (const row of records) row.user_id = subject
  const fixture = contextClient(rows, { failTable, onRead: (table, read) => {
    const query = fixture.traces.filter(trace => trace.table === table)[read - 1]
    if (table === 'coach_checkins' && query?.filters.some(([column]) => column === 'responses->>pain')) onSafetyFeedbackRead?.()
    if (table === 'coach_daily_checkins' && query?.columns.includes('session_draft')) onStoredDraftRead?.()
  } })
  const updateDraft = vi.fn((patch: { session_draft: unknown }) => {
    const filters = new Map<string, unknown>()
    const query = {
      eq(column: string, value: unknown) { filters.set(column, value); return query },
      is(column: string, value: null) { filters.set(column, value); return query },
      async select(columns: string) {
        expect([...filters.keys()]).toEqual(['user_id', 'local_date', 'check_in_revision', 'session_draft->>revision'])
        beforeDraftWrite?.()
        const found = rows.coach_daily_checkins.filter(row => [...filters].every(([key, value]) => {
          const stored = row.session_draft as { revision?: string } | undefined
          return (key === 'session_draft->>revision' ? stored?.revision ?? null : row[key]) === value
        }))
        const data = found.map(row => {
          Object.assign(row, patch)
          return Object.fromEntries(columns.split(',').map(column => [column, row[column]]))
        })
        afterDraftWrite?.()
        return loseDraftReceipt ? { data: null, error: { message: 'Connection lost after updating the row' } } : { data, error: null }
      },
    }
    return query
  })
  const draftStorage = {
    from: vi.fn((table: string) => {
      expect(table).toBe('coach_daily_checkins')
      return { update: updateDraft }
    }),
  } as unknown as typeof fixture.db
  Object.assign(fixture.db.auth, {
    getClaims: async () => ({ data: { claims: {
      iss: config.issuer, aud: config.resource, client_id: config.clientId, sub: subject,
      role: 'authenticated', scope: 'email', session_id: '30000000-0000-4000-8000-000000000001',
      exp: Math.floor(Date.now() / 1000) + 600,
    } }, error: null }),
    getUser: async () => ({ data: { user: { id: subject } }, error: null }),
  })
  const dependencies: CoachingMcpDependencies = {
    client: () => fixture.db,
    createDraftStorageClient: storeDrafts ? () => draftStorage : undefined,
    fetch: async (input, init) => {
      expect(String(input)).toBe(`${config.issuer}/oauth/userinfo`)
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer synthetic-token')
      return Response.json({ sub: subject })
    },
  }
  const request = (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
    handleCoachingMcp(new Request(input, init), config, dependencies)
  async function openClient() {
    const client = new Client({ name: 'synthetic-session-draft-client', version: '1.0.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(config.resource), {
      requestInit: { headers: { Authorization: 'Bearer synthetic-token' } }, fetch: request,
    }))
    return client
  }
  return { ...fixture, client: await openClient(), openClient, rows, updateDraft }
}

const prepare = (arguments_: Record<string, unknown> = { tzOffset }) => ({ name: prepareName, arguments: arguments_ })

interface ReadyEvidence {
  status: 'ready'
  contextId: string
  evidence: { goals: { id: string }[] }
}

async function prepareReady(client: Client, arguments_?: Record<string, unknown>) {
  const result = await client.callTool(prepare(arguments_))
  expect(result.isError).not.toBe(true)
  expect(result.structuredContent).toMatchObject({ status: 'ready', workflowVersion: version,
    contextId: expect.any(String), evidence: { goals: [expect.objectContaining({ id: expect.any(String) })] } })
  return result.structuredContent as unknown as ReadyEvidence
}

function validDraft(goalId: string) {
  return {
    title: 'Synthetic track session for the 5 km goal',
    objective: 'Practice a repeatable aerobic running pace.',
    goalId,
    sourceWorkoutIds: [latestWorkout],
    weekReview: 'Two workouts are logged in this window. The later workout is recent work evidence.',
    checkInAdjustment: 'Usual readiness. Start at a comfortable effort and reassess.',
    rationale: 'The scheduled easy session supports repeatable running while preserving recovery.',
    planUse: 'follow',
    warmUp: [{ activity: 'Walk and ease into jogging', dose: '5 min', effort: 'Easy', rest: 'As needed' }],
    mainWork: [{ activity: 'Easy aerobic run', dose: '20 min', effort: 'Conversational', rest: 'Walk briefly if needed' }],
    supportingWork: [], cooldown: [],
    scaleWhen: 'Slow down if full sentences become difficult.', stopWhen: 'Stop for sharp or escalating pain.',
  }
}

const show = (contextId: string, draft: unknown) => ({ name: showName, arguments: { tzOffset, contextId, draft } })
const save = (contextId: string, draft: unknown, athleteEditFeedback?: string) => ({ name: saveName,
  arguments: { tzOffset, contextId, draft, ...(athleteEditFeedback === undefined ? {} : { athleteEditFeedback }) } })
const readToday = (draftOnly = false) => ({
  name: 'open_socius_today', arguments: { tzOffset, ...(draftOnly ? { sessionDraftOnly: true } : {}) },
})

describe('Today session draft over authenticated stateless MCP', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(clock)
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'false')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', undefined)
    vi.stubEnv('RECOMMENDATIONS_ENABLED', 'false')
  })

  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

  it('dates advisory recovery by the linked wake day even after UTC midnight', async () => {
    const rows = scoredRows(seedRows())
    const { client, writes } = await connect({ rows })
    try {
      const response = await client.callTool(prepare({ tzOffset, previewOnly: true }))
      expect(response.structuredContent).toMatchObject({ status: 'ready', evidence: { whoopRecovery: {
        status: 'current', recoveryScore: 71, usableAsCurrent: true, advisoryOnly: true,
        currentForLocalDate: localDate, providerUpdatedAt: rows.whoop_recovery[0].provider_updated_at,
        freshness: { basis: 'linked_sleep_end', at: rows.whoop_sleep[0].provider_interval_end },
      } } })
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('asks once about missing overall priority-session effort and carries corrected evidence across reopen', async () => {
    const { client, openClient, rows, writes, updateDraft } = await connect()
    const accepted = structuredClone(rows.prescribed_sessions)
    const requirements = structuredClone(rows.coach_memories)
    async function packet(active: Client) {
      const result = await active.callTool(prepare())
      expect(result.isError).not.toBe(true)
      expect(result.structuredContent).toMatchObject({ status: 'ready', evidence: { daySchedule: 'planned' } })
      const text = JSON.stringify(result.structuredContent)
      expect(result.content).toEqual([{ type: 'text', text }])
      expect(text.length).toBeLessThanOrEqual(COACHING_CONTEXT_MAX_CHARACTERS)
      expect(text).not.toMatch(/private workout narrative|private workout attachment|sessionDraftHtml/)
      expect(result._meta?.sessionDraft).toBeUndefined()
      return result.structuredContent as unknown as ReadyEvidence & { evidence: {
        postSession: { workoutId: string; revision: number; sessionRpe: number | null; question: string | null; guidance: string }
        acceptedSession: unknown; requirements: unknown; workouts: { id: string; revision: number; sessionEffort: unknown }[]
      } }
    }
    try {
      const tool = (await client.listTools()).tools.find(item => item.name === prepareName)
      expect(tool?.description).toContain('evidence.postSession')
      expect(client.getInstructions()).toContain('postSession.question')
      const missing = await packet(client)
      expect(missing.evidence.postSession).toEqual({ workoutId: latestWorkout, revision: 1, sessionRpe: null,
        question: expect.stringMatching(/1 to 10.*2026-10-17.*session overall\?$/), guidance: expect.stringContaining('planned dose') })
      expect(missing.evidence.postSession.question?.match(/\?/g)).toHaveLength(1)
      expect((await packet(client)).contextId).toBe(missing.contextId)

      // The fixture already has hardest-set RPE 7. Only an explicit session rating answers the question.
      const provenance = rows.workouts[2].capture_provenance as { fields: Record<string, unknown> }
      rows.workouts[2] = { ...rows.workouts[2], rpe: 9, capture_revision: 2, updated_at: '2026-10-18T18:00:00.000Z',
        capture_provenance: { ...provenance, fields: { ...provenance.fields,
          rpe: { origin: 'athlete_reported', reviewState: 'athlete_confirmed' } } } }
      const complete = await packet(client)
      expect(complete.evidence.postSession).toMatchObject({ workoutId: latestWorkout, revision: 2, sessionRpe: 9, question: null })
      expect(complete.evidence.postSession.guidance).toMatch(/fatigue|recovery/i)
      expect(complete.contextId).not.toBe(missing.contextId)
      rows.workouts[2] = { ...rows.workouts[2], rpe: 4, capture_revision: 3, updated_at: '2026-10-18T19:00:00.000Z',
        capture_provenance: { ...provenance, fields: { ...provenance.fields,
          rpe: { origin: 'athlete_reported', reviewState: 'corrected' } } } }
      const expired = await client.callTool(show(complete.contextId, validDraft(complete.evidence.goals[0].id)))
      expect(expired.isError).toBe(true)
      expect(expired._meta?.sessionDraft).toBeUndefined()
      const corrected = await packet(client)
      expect(corrected.contextId).not.toBe(complete.contextId)
      expect(corrected.evidence.postSession).toMatchObject({ workoutId: latestWorkout, revision: 3, sessionRpe: 4,
        question: null, guidance: expect.stringMatching(/corrected effort.*previous recommendation/i) })
      expect(corrected.evidence.postSession.guidance).not.toBe(complete.evidence.postSession.guidance)
      expect(corrected.evidence.postSession.guidance).toContain('4/10')
      expect(corrected.evidence.postSession.guidance).toContain('usual planned dose')
      expect(corrected.evidence.workouts.filter(item => item.id === latestWorkout)).toEqual([
        expect.objectContaining({ revision: 3, sessionEffort: expect.objectContaining({ value: 4, reviewState: 'corrected' }) }),
      ])
      expect(corrected.evidence.acceptedSession).toEqual(missing.evidence.acceptedSession)
      expect(corrected.evidence.requirements).toEqual(missing.evidence.requirements)
      const reopened = await openClient()
      try {
        const recovered = await packet(reopened)
        expect(recovered.contextId).toBe(corrected.contextId)
        expect(recovered.evidence.postSession).toEqual(corrected.evidence.postSession)
      } finally { await reopened.close() }
      expect(rows.prescribed_sessions).toEqual(accepted)
      expect(rows.coach_memories).toEqual(requirements)
      expect(writes).not.toHaveBeenCalled()
      expect(updateDraft).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('keeps the owner’s recorded session effort separate from older missing effort and another athlete’s workout', async () => {
    const rows = seedRows()
    rows.workouts[2].rpe = 6
    const { client, writes, updateDraft } = await connect({ rows })
    const foreignId = '10000000-0000-4000-8000-000000000029'
    rows.workouts.push({ ...workout(foreignId, localDate), user_id: other, rpe: 10 })
    try {
      const result = await client.callTool(prepare())
      expect(result.isError).not.toBe(true)
      expect(result.structuredContent).toMatchObject({ status: 'ready', evidence: {
        alreadyTrainedToday: false, postSession: { workoutId: latestWorkout, revision: 1, sessionRpe: 6, question: null },
      } })
      expect(JSON.stringify(result.content)).not.toContain(foreignId)
      expect(writes).not.toHaveBeenCalled()
      expect(updateDraft).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it.each(['stale', 'already trained', 'no planned session', 'unconfirmed effort'] as const)(
    'omits the post-session question for %s evidence', async scenario => {
      const rows = seedRows()
      if (scenario === 'stale') rows.workouts[2] = workout(latestWorkout, '2026-10-10')
      if (scenario === 'already trained') rows.workouts.push(workout('10000000-0000-4000-8000-000000000026', localDate))
      if (scenario === 'no planned session') rows.prescribed_sessions = []
      if (scenario === 'unconfirmed effort') {
        const provenance = rows.workouts[2].capture_provenance as { fields: Record<string, unknown> }
        rows.workouts[2] = { ...rows.workouts[2], rpe: 8, capture_provenance: { ...provenance, fields: {
          ...provenance.fields, rpe: { origin: 'model_estimated', reviewState: 'unreviewed' },
        } } }
      }
      const { client, writes, updateDraft } = await connect({ rows })
      try {
        const result = await client.callTool(prepare({ tzOffset, previewOnly: true }))
        expect(result.isError).not.toBe(true)
        expect(result.structuredContent).toMatchObject({ status: 'ready', evidence: { postSession: null } })
        expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }])
        expect(writes).not.toHaveBeenCalled()
        expect(updateDraft).not.toHaveBeenCalled()
      } finally { await client.close() }
    })

  it('mounts read-only preparation and display for the verified Today owner without enabling writes', async () => {
    const { client, writes } = await connect()
    try {
      const tools = (await client.listTools()).tools
      for (const name of [prepareName, showName]) {
        expect(tools).toContainEqual(expect.objectContaining({ name, annotations: expect.objectContaining({ readOnlyHint: true }) }))
      }
      expect(tools.map(tool => tool.name)).not.toContain('save_socius_today_check_in')
      const prepared = await prepareReady(client)
      expect(tools.map(tool => tool.name)).not.toContain(saveName)
      await expect(client.callTool(save(prepared.contextId, validDraft(prepared.evidence.goals[0].id))))
        .rejects.toMatchObject({ code: -32602 })
      expect((await client.listResources()).resources).toContainEqual(expect.objectContaining({ uri: draftResource }))
      expect((await client.readResource({ uri: draftResource })).contents).toContainEqual(expect.objectContaining({
        uri: draftResource, mimeType: 'text/html;profile=mcp-app', text: expect.any(String),
      }))
      for (const legacyUri of ['ui://socius/session-draft-v1.html', 'ui://socius/session-draft-v2.html', 'ui://socius/session-draft-v3.html', 'ui://socius/session-draft-v4.html']) {
        expect((await client.readResource({ uri: legacyUri })).contents).toEqual(
          (await client.readResource({ uri: draftResource })).contents.map(content => ({ ...content, uri: legacyUri })),
        )
      }
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('keeps Today check-ins available without advertising an unavailable draft writer', async () => {
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    const { client } = await connect()
    try {
      const tools = (await client.listTools()).tools.map(tool => tool.name)
      expect(tools).toContain('save_socius_today_check_in')
      expect(tools).not.toContain(saveName)
      const today = await client.callTool(readToday())
      expect(today._meta).toMatchObject({ checkInEnabled: true })
      expect(today._meta).not.toHaveProperty('sessionDraftSavingEnabled')
    } finally { await client.close() }
  })

  it('saves the actionable Today session by default and reopens it on the same local day', async () => {
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    const rows = seedRows()
    rows.coach_daily_checkins[0].check_in_revision = checkInRevision
    const { client, openClient, traces, updateDraft, writes } = await connect({ rows, storeDrafts: true })
    try {
      const tools = (await client.listTools()).tools
      const draftPreparation = tools.find(tool => tool.name === prepareName)
      expect(draftPreparation?.description).toContain(`For an actionable Today session, use ${saveName} when available.`)
      expect(draftPreparation?.description).toContain(`For an explicit preview or hypothetical session, set previewOnly and use ${showName}.`)
      expect(client.getInstructions()).toContain('The request authorizes saving to Today.')
      expect(tools).toContainEqual(expect.objectContaining({ name: showName, annotations: expect.objectContaining({ readOnlyHint: true }) }))
      expect(tools).toContainEqual(expect.objectContaining({ name: saveName,
        annotations: expect.objectContaining({ readOnlyHint: false, destructiveHint: false }),
      }))
      const before = await client.callTool(readToday())
      expect(before._meta).toMatchObject({ sessionDraftSavingEnabled: true, today: { date: localDate,
        sessionDraftStatus: 'missing', assessment: { revision: checkInRevision },
      } })
      const generic = await client.callTool({ name: 'get_coaching_context', arguments: { tzOffset } })
      expect(generic.structuredContent).not.toHaveProperty('context.dailyCheckIn.revision')
      const beforePolling = traces.length
      const pending = await client.callTool(readToday(true))
      expect(pending._meta?.today).toEqual({ date: localDate, sessionDraftStatus: 'missing' })
      expect(traces.slice(beforePolling).map(trace => trace.table)).toEqual(['coach_daily_checkins'])

      const prepared = await prepareReady(client, { tzOffset, previewOnly: true })
      expect(JSON.stringify(prepared)).not.toContain(checkInRevision)
      const draft = validDraft(prepared.evidence.goals[0].id)
      const preview = await client.callTool(show(prepared.contextId, draft))
      expect(preview.structuredContent).toMatchObject({ status: 'validated', savedToToday: false })
      expect(preview.content).toMatchObject([{ type: 'text', text: expect.stringContaining('unsaved preview') }])
      expect(updateDraft).not.toHaveBeenCalled()
      const notDateBound = await client.callTool(save(prepared.contextId, draft))
      expect(notDateBound.isError).toBe(true)
      expect(notDateBound.structuredContent).toBeUndefined()
      expect(notDateBound.content).toMatchObject([{ type: 'text', text: expect.stringContaining('normal mode') }])
      expect(updateDraft).not.toHaveBeenCalled()

      const confirmed = await prepareReady(client)
      const accidentalPreview = await client.callTool(show(confirmed.contextId, draft))
      expect(accidentalPreview).toMatchObject({ isError: true, content: [{ type: 'text', text: expect.stringContaining('Use the save tool') }] })
      expect(updateDraft).not.toHaveBeenCalled()
      const withWrongOffset = await client.callTool({ name: saveName,
        arguments: { tzOffset: tzOffset + 60, contextId: confirmed.contextId, draft },
      })
      expect(withWrongOffset.isError).toBe(true)
      expect(updateDraft).not.toHaveBeenCalled()
      const saved = await client.callTool(save(confirmed.contextId, draft))
      expect(saved.structuredContent).toMatchObject({ status: 'validated', savedToToday: true })
      expect(saved.content).toMatchObject([{ type: 'text', text: expect.stringContaining('saved in Today') }])
      expect(updateDraft).toHaveBeenCalledTimes(1)
      expect(writes).not.toHaveBeenCalled()
      expect(rows.coach_daily_checkins[0].session_draft).toMatchObject({ date: localDate, draft: saved._meta?.sessionDraft,
        revision: expect.any(String), editFeedback: [] })

      const reopened = await openClient()
      try {
        for (const draftOnly of [false, true]) {
          const result = await reopened.callTool(readToday(draftOnly))
          expect(result._meta?.today).toMatchObject({ date: localDate, sessionDraftStatus: 'saved',
            sessionDraft: saved._meta?.sessionDraft, assessment: { revision: checkInRevision },
          })
          expect(result._meta?.today).not.toHaveProperty('workoutRecommendation.reviewBeforeTraining', true)
          expect(result._meta?.today).toHaveProperty('sessionSaveKind', 'first')
          expect(JSON.stringify(result.content)).not.toContain(draft.title)
          expect(result.structuredContent).toBeUndefined()
        }

        seedCanonicalReview(rows, 'pause_review')
        const held = await reopened.callTool(readToday(true))
        expect(held._meta?.today).toMatchObject({ date: localDate, sessionDraftStatus: 'held',
          workoutRecommendation: { reviewBeforeTraining: true },
        })
        expect(held._meta?.today).not.toHaveProperty('sessionDraft')
        expect(held._meta?.today).not.toHaveProperty('sessionSaveKind')
        rows.coach_weekly_reviews = []
        const restrictions = rows.coach_memories.find(row => row.memory_key === 'training_constraints')!
        restrictions.version = 2
        restrictions.content = { constraints: 'Avoid running during symptom recovery' }
        const stale = await reopened.callTool(readToday(true))
        expect(stale._meta?.today).toMatchObject({ date: localDate, sessionDraftStatus: 'missing' })
        expect(stale._meta?.today).not.toHaveProperty('sessionDraft')
        expect(stale._meta?.today).not.toHaveProperty('sessionSaveKind')

        vi.setSystemTime('2026-10-19T06:00:01Z')
        const tomorrow = await reopened.callTool(readToday(true))
        expect(tomorrow._meta?.today).toEqual({ date: '2026-10-19', sessionDraftStatus: 'missing' })
        expect(rows.coach_daily_checkins[0].session_draft).toBeDefined()
      } finally { await reopened.close() }
    } finally { await client.close() }
  })

  it('confirms a lost write response only after the exact draft is read back in Today', async () => {
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    const rows = seedRows()
    rows.coach_daily_checkins[0].check_in_revision = checkInRevision
    const { client, openClient, updateDraft } = await connect({ rows, storeDrafts: true, loseDraftReceipt: true })
    try {
      const prepared = await prepareReady(client, { tzOffset, expectedLocalDate: localDate, expectedCheckInRevision: checkInRevision })
      const draft = validDraft(prepared.evidence.goals[0].id)
      const attempted = await client.callTool(save(prepared.contextId, draft))
      expect(attempted.isError).not.toBe(true)
      expect(attempted.structuredContent).toMatchObject({ status: 'validated', savedToToday: true, date: localDate })
      const reopened = await openClient()
      try {
        const today = await reopened.callTool(readToday())
        expect(today._meta?.today).toMatchObject({ sessionDraftStatus: 'saved', sessionDraft: { title: draft.title } })
        expect(updateDraft).toHaveBeenCalledTimes(1)
      } finally { await reopened.close() }
    } finally { await client.close() }
  })

  it('revises the saved session with private athlete feedback and rejects an old prepared edit', async () => {
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    const rows = seedRows()
    const row = rows.coach_daily_checkins[0]
    row.check_in_revision = checkInRevision
    const { client, openClient, updateDraft } = await connect({ rows, storeDrafts: true })
    try {
      const prepared = await prepareReady(client)
      const original = validDraft(prepared.evidence.goals[0].id)
      expect((await client.callTool(save(prepared.contextId, original))).structuredContent).toMatchObject({ savedToToday: true })
      const { revision: originalRevision } = row.session_draft as { revision: string }
      const reopened = await openClient()
      try {
        const base = await prepareReady(reopened)
        expect(base).toMatchObject({ savedSession: { title: original.title, mainWork: original.mainWork } })
        const revised = { ...original, title: 'Short easy run', planUse: 'adjust', mainWork: [{ ...original.mainWork[0], dose: '10 min' }] }
        const feedback = 'Make the run 10 minutes. I have a tight schedule.'
        const receipt = await reopened.callTool(save(base.contextId, revised, feedback))
        expect(receipt.structuredContent).toMatchObject({ savedToToday: true, editFeedbackLogged: true })
        expect(JSON.stringify(receipt)).not.toContain(feedback)
        expect(row.session_draft).toMatchObject({ draft: { title: revised.title, mainWork: revised.mainWork }, editFeedback: [{
          text: feedback, recordedAt: clock, previousDraftRevision: originalRevision, draftRevision: expect.any(String),
        }] })
        const visible = await reopened.callTool(readToday())
        expect(visible._meta?.today).toMatchObject({ sessionDraftStatus: 'saved', sessionDraft: { title: revised.title } })
        expect(JSON.stringify(visible)).not.toContain(feedback)
        for (const view of [visible, await reopened.callTool(readToday(true))]) {
          expect(view._meta?.today).toHaveProperty('sessionSaveKind', 'revised')
          expect(JSON.stringify(view)).not.toContain(feedback)
          expect(JSON.stringify(view.content)).not.toContain('sessionSaveKind')
        }
        const latest = await prepareReady(reopened)
        expect(latest).toMatchObject({ savedSession: { title: revised.title } })
        expect(JSON.stringify(latest)).not.toContain(feedback)

        const stale = await client.callTool(save(base.contextId, original, 'Keep the original duration.'))
        expect(stale).toMatchObject({ isError: true, content: [{ type: 'text', text: expect.stringContaining('another session was saved') }] })
        expect(updateDraft).toHaveBeenCalledTimes(2)
        expect(row.session_draft).toMatchObject({ draft: { title: revised.title }, editFeedback: [{ text: feedback }] })

        const repeated = await reopened.callTool(save(latest.contextId, revised))
        expect(repeated.structuredContent).toMatchObject({ savedToToday: true })
        expect(repeated.structuredContent).not.toHaveProperty('editFeedbackLogged')
        const unexplained = await reopened.callTool(save(latest.contextId, { ...revised, title: 'An unrequested replacement' }))
        expect(unexplained).toMatchObject({ isError: true, content: [{ type: 'text', text: expect.stringContaining('Include the athlete’s edit feedback') }] })
        expect(updateDraft).toHaveBeenCalledTimes(2)
        expect(row.session_draft).toMatchObject({ draft: { title: revised.title }, editFeedback: [{ text: feedback }] })
      } finally { await reopened.close() }
    } finally { await client.close() }
  })

  it('does not attribute earlier feedback to a new draft after restrictions change', async () => {
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    const rows = seedRows()
    const row = rows.coach_daily_checkins[0]
    row.check_in_revision = checkInRevision
    const { client } = await connect({ rows, storeDrafts: true })
    try {
      const first = await prepareReady(client)
      const original = validDraft(first.evidence.goals[0].id)
      expect((await client.callTool(save(first.contextId, original))).structuredContent).toMatchObject({ savedToToday: true })
      const next = await prepareReady(client)
      const feedback = 'Keep the session short.'
      const revised = { ...original, title: 'Short easy run', planUse: 'adjust' }
      expect((await client.callTool(save(next.contextId, revised, feedback))).structuredContent).toMatchObject({ editFeedbackLogged: true })
      const previous = row.session_draft as { revision: string }
      const restrictions = rows.coach_memories.find(r => r.memory_key === 'training_constraints')!
      restrictions.version = 2
      restrictions.content = { constraints: 'No overhead lifting', constraintKinds: ['no_overhead'] }
      const fresh = await prepareReady(client)
      expect((await client.callTool(save(fresh.contextId, original))).structuredContent).toMatchObject({ savedToToday: true })
      expect(row.session_draft).toMatchObject({ editFeedback: [{ draftRevision: previous.revision }] })
      expect((row.session_draft as { revision: string }).revision).not.toBe(previous.revision)
      for (const draftOnly of [false, true]) {
        const result = await client.callTool(readToday(draftOnly))
        expect(result._meta?.today).toMatchObject({ sessionDraftStatus: 'saved', sessionDraft: { title: original.title } })
        expect((result._meta?.today as Record<string, unknown>).sessionSaveKind).toBeUndefined()
        expect(JSON.stringify(result)).not.toContain(feedback)
      }
    } finally { await client.close() }
  })

  it('rejects a draft changed after validation before writing any edit feedback', async () => {
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    const rows = seedRows()
    const row = rows.coach_daily_checkins[0]
    row.check_in_revision = checkInRevision
    let concurrent: Record<string, unknown> | undefined
    const { client, updateDraft } = await connect({ rows, storeDrafts: true, beforeDraftWrite: () => {
      if (concurrent) row.session_draft = concurrent
    } })
    try {
      const first = await prepareReady(client)
      const draft = validDraft(first.evidence.goals[0].id)
      expect((await client.callTool(save(first.contextId, draft))).structuredContent).toMatchObject({ savedToToday: true })
      const second = await prepareReady(client)
      const stored = row.session_draft as { draft: { title: string } }
      concurrent = { ...stored, revision: '10000000-0000-4000-8000-000000000099', draft: { ...stored.draft, title: 'Concurrent edit' } }
      const stale = await client.callTool(save(second.contextId, { ...draft, title: 'Delayed edit' }, 'Use less time today.'))
      expect(stale).toMatchObject({ isError: true, content: [{ type: 'text', text: expect.stringContaining('Today session changed') }] })
      expect(row.session_draft).toEqual(concurrent)
      expect(updateDraft).toHaveBeenCalledTimes(2)
    } finally { await client.close() }
  })

  it.each(['safety hold', 'newer draft'] as const)(
    'withholds a save confirmation when a %s prevents exact Today readback', async change => {
      vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
      const rows = seedRows()
      const row = rows.coach_daily_checkins[0]
      row.check_in_revision = checkInRevision
      const { client, updateDraft } = await connect({ rows, storeDrafts: true, loseDraftReceipt: change === 'newer draft',
        afterDraftWrite: () => {
          if (change === 'safety hold') {
            seedCanonicalReview(rows, 'pause_review')
            return
          }
          const stored = row.session_draft as { draft: { title: string } }
          row.session_draft = { ...stored, draft: { ...stored.draft, title: 'Newer draft' } }
        },
      })
      try {
        const prepared = await prepareReady(client, { tzOffset, expectedLocalDate: localDate, expectedCheckInRevision: checkInRevision })
        const attempted = await client.callTool(save(prepared.contextId, validDraft(prepared.evidence.goals[0].id)))
        expect(attempted.isError).toBe(true)
        expect(attempted.structuredContent).toBeUndefined()
        expect(attempted.content).toMatchObject([{ type: 'text', text: expect.stringContaining('Check Today before trying again') }])
        const today = await client.callTool(readToday())
        expect(today._meta?.today).toMatchObject(change === 'safety hold' ? { sessionDraftStatus: 'held' }
          : { sessionDraftStatus: 'saved', sessionDraft: { title: 'Newer draft' } })
        expect(updateDraft).toHaveBeenCalledTimes(1)
      } finally { await client.close() }
    },
  )

  it('reports an unconfirmed save when the stored draft read fails', async () => {
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    const rows = seedRows()
    rows.coach_daily_checkins[0].check_in_revision = checkInRevision
    let failRead = false
    const { client, updateDraft } = await connect({ rows, storeDrafts: true,
      afterDraftWrite: () => { failRead = true },
      onStoredDraftRead: () => { if (failRead) throw new Error('private provider failure') },
    })
    try {
      const prepared = await prepareReady(client, { tzOffset, expectedLocalDate: localDate, expectedCheckInRevision: checkInRevision })
      const draft = validDraft(prepared.evidence.goals[0].id)
      const attempted = await client.callTool(save(prepared.contextId, draft))
      expect(attempted).toMatchObject({ isError: true, content: [{ type: 'text', text: expect.stringContaining('Check Today before trying again') }] })
      expect(attempted.structuredContent).toBeUndefined()
      expect(JSON.stringify(attempted)).not.toContain('private provider failure')
      failRead = false
      const today = await client.callTool(readToday())
      expect(today._meta?.today).toMatchObject({ sessionDraftStatus: 'saved', sessionDraft: { title: draft.title } })
      expect(updateDraft).toHaveBeenCalledTimes(1)
    } finally { await client.close() }
  })

  it('rejects a prepared draft if the check-in revision changed even when answers match again', async () => {
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    const rows = seedRows()
    rows.coach_daily_checkins[0].check_in_revision = checkInRevision
    const { client, updateDraft } = await connect({ rows, storeDrafts: true })
    try {
      const expected = { tzOffset, expectedLocalDate: localDate, expectedCheckInRevision: checkInRevision }
      const prepared = await prepareReady(client, expected)
      rows.coach_daily_checkins[0].check_in_revision = '10000000-0000-4000-8000-000000000008'
      const delayed = await client.callTool(prepare(expected))
      expect(delayed.isError).toBe(true)
      expect(delayed.content).toMatchObject([{ type: 'text', text: expect.stringContaining('saved check-in changed') }])
      const stale = await client.callTool(save(prepared.contextId, validDraft(prepared.evidence.goals[0].id)))
      expect(stale.isError).toBe(true)
      expect(stale.content).toMatchObject([{ type: 'text', text: expect.stringContaining('evidence changed') }])
      expect(updateDraft).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('keeps draft tools and the rendering resource out of another verified athlete session', async () => {
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    const { client, db, writes, updateDraft } = await connect({ subject: other, storeDrafts: true })
    try {
      expect((await client.listTools()).tools.map(tool => tool.name)).not.toContain(prepareName)
      expect((await client.listTools()).tools.map(tool => tool.name)).not.toContain(showName)
      expect((await client.listTools()).tools.map(tool => tool.name)).not.toContain(saveName)
      expect(client.getServerCapabilities()?.resources).toBeUndefined()
      await expect(client.callTool(prepare())).rejects.toMatchObject({ code: -32602 })
      await expect(client.callTool(show('a'.repeat(64), validDraft('goal:5k')))).rejects.toMatchObject({ code: -32602 })
      await expect(client.callTool(save('a'.repeat(64), validDraft('goal:5k')))).rejects.toMatchObject({ code: -32602 })
      expect(db.from).not.toHaveBeenCalled()
      expect(writes).not.toHaveBeenCalled()
      expect(updateDraft).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('rejects a caller-selected window before reading athlete evidence', async () => {
    const { client, db, writes } = await connect()
    try {
      const result = await client.callTool(prepare({ tzOffset, days: 7 }))
      expect(result.isError).toBe(true)
      expect(result.structuredContent ?? {}).not.toHaveProperty('contextId')
      expect(db.from).not.toHaveBeenCalled()
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('binds an automatic draft request to the verified check-in date across midnight', async () => {
    const { client, db, writes } = await connect()
    try {
      const action = prepare({ tzOffset, expectedLocalDate: localDate })
      expect((await client.callTool(action)).structuredContent).toMatchObject({ status: 'ready', evidence: { date: localDate } })
      const reads = vi.mocked(db.from).mock.calls.length
      vi.setSystemTime('2026-10-19T06:00:01.000Z')
      const delayed = await client.callTool(action)
      expect(delayed.isError).toBe(true)
      expect(delayed.structuredContent ?? {}).not.toHaveProperty('contextId')
      expect(delayed.content).toMatchObject([{ type: 'text', text: expect.stringContaining('different local date') }])
      expect(db.from).toHaveBeenCalledTimes(reads)
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('freezes the inclusive 28-day evidence, playbook publication, and one editable draft with no writes', async () => {
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    const { client, rows, writes, traces } = await connect()
    const saved = structuredClone(rows)
    try {
      const prepared = await client.callTool(prepare())
      expect(prepared.isError).not.toBe(true)
      expect(prepared.structuredContent).toMatchObject({ status: 'ready', workflowVersion: version, contextId: expect.any(String), evidence: {
        date: localDate, window: { startsOn: '2026-09-21', endsOn: localDate },
        goals: [expect.objectContaining({ id: 'goal:5k', statement: 'Improve 5000 meter time' })],
        daySchedule: 'planned', hasPlannedSession: true,
        historyCoverage: { complete: true, athleteCoverage: 'unknown' },
        checkIn: { fatigue: 'usual', sleep: 'usual' }, checkInScale: 'relative-to-usual',
        playbook: { version: 'external-coaching-0.3.2', contentHash: expect.stringMatching(/^[a-f0-9]{64}$/),
          selectedDomains: ['assessment', 'conditioning', 'recovery'] },
        weeks: [
          { startsOn: '2026-09-21', endsOn: '2026-09-27', workoutIds: [firstWorkout], loggedWorkoutCount: 1 },
          { startsOn: '2026-09-28', endsOn: '2026-10-04', workoutIds: [], loggedWorkoutCount: 0 },
          { startsOn: '2026-10-05', endsOn: '2026-10-11', workoutIds: [], loggedWorkoutCount: 0 },
          { startsOn: '2026-10-12', endsOn: localDate, workoutIds: [latestWorkout], loggedWorkoutCount: 1 },
        ], alreadyTrainedToday: false,
      } })
      const packet = prepared.structuredContent as unknown as ReadyEvidence & {
        evidence: { workouts: { id: string; date: string }[]; playbook: { version: string; contentHash: string } }
      }
      expect(packet.evidence.workouts.map(({ id, date }) => [id, date]).sort()).toEqual([
        [firstWorkout, '2026-09-21'], [latestWorkout, '2026-10-17'],
      ])
      const reference = await client.callTool({ name: 'get_coaching_reference', arguments: { version: packet.evidence.playbook.version } })
      expect(reference.structuredContent).toMatchObject({ reference: {
        version: packet.evidence.playbook.version, contentHash: packet.evidence.playbook.contentHash,
      } })
      expect(JSON.stringify(prepared)).not.toContain('private workout narrative')
      expect(JSON.stringify(prepared)).not.toContain('private workout attachment')

      const draft = validDraft(packet.evidence.goals[0].id)
      const shown = await client.callTool(show(packet.contextId, draft))
      expect(shown.isError).not.toBe(true)
      expect(shown.structuredContent).toMatchObject({ status: 'validated', date: localDate, contextId: packet.contextId })
      expect(shown._meta?.sessionDraft).toBeDefined()
      expect(JSON.stringify(shown._meta?.sessionDraft)).toContain(draft.title)
      expect(JSON.stringify(shown.content)).not.toContain(draft.title)
      expect(rows).toEqual(saved)
      expect(traces.every(trace => trace.filters.some(([key, value]) => key === 'user_id' && value === owner))).toBe(true)
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it.each([
    { goalType: 'typed hypertrophy', selectedDomains: ['assessment', 'strength', 'recovery'], goalId: 'goal:hypertrophy' },
    { goalType: 'legacy', selectedDomains: ['assessment', 'recovery'], goalId: 'primary_goal' },
  ])('automatically supplies the programming guide for a $goalType goal before drafting', async ({ goalType, selectedDomains, goalId }) => {
    const rows = seedRows()
    if (goalType === 'typed hypertrophy') {
      const memory = rows.coach_memories.find(row => row.memory_key === 'training_intent')!
      const strengthIntent = intent()
      const goal = strengthIntent.outcomes[0].goal
      strengthIntent.outcomes[0] = {
        ...strengthIntent.outcomes[0], domain: 'hypertrophy', measurement: null,
        binding: { movementId: null, distance: null, equipmentIds: [], variation: null },
        goal: { ...goal, id: goalId, kind: 'process', statement: 'Train consistently to build upper-body muscle',
          requiredQualityIds: ['training_adherence'] },
      }
      memory.content = strengthIntent
    } else {
      rows.coach_memories = rows.coach_memories.filter(row => row.memory_key !== 'training_intent')
    }
    const { client, writes } = await connect({ rows })
    try {
      const prepared = await client.callTool(prepare())
      expect(prepared.isError).not.toBe(true)
      expect(prepared.structuredContent).toMatchObject({ status: 'ready', evidence: {
        goals: [expect.objectContaining({ id: goalId })],
        playbook: { version: 'external-coaching-0.3.2', selectedDomains,
          reference: { programmingGuide: { steps: expect.arrayContaining([
            expect.objectContaining({ id: 'set_build_and_maintenance_dose' }),
            expect.objectContaining({ id: 'review_month' }),
          ]) } } },
      } })
      const packet = prepared.structuredContent as unknown as { evidence: { playbook: unknown } }
      const reference = await client.callTool({ name: 'get_coaching_reference', arguments: { domains: selectedDomains } })
      expect(reference.isError).toBe(false)
      expect(reference.structuredContent).toEqual({ reference: packet.evidence.playbook })
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it.each([
    ['unknown goal', { goalId: 'foreign-goal' }],
    ['out-of-window workout', { sourceWorkoutIds: [outsideWorkout] }],
    ['duplicate workout', { sourceWorkoutIds: [latestWorkout, latestWorkout] }],
    ['missing main work', { mainWork: [] }],
    ['blank stop criteria', { stopWhen: ' ' }],
    ['new plan despite a scheduled session', { planUse: 'new' }],
  ])('rejects %s before rendering a draft', async (_label, change) => {
    const { client, writes } = await connect()
    try {
      const prepared = await prepareReady(client)
      const result = await client.callTool(show(prepared.contextId, { ...validDraft(prepared.evidence.goals[0].id), ...change }))
      expect(result.isError).toBe(true)
      expect(result._meta?.sessionDraft).toBeUndefined()
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('keeps dated advisory recovery and partial local meal logs stable through a write-enabled preview', async () => {
    vi.stubEnv('SOCIUS_MCP_ACTIVITY_UI_ENABLED', 'true')
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    const rows = seedRows()
    rows.coach_daily_checkins[0].check_in_revision = checkInRevision
    const meal = (id: string, meal_timestamp: string, total_protein: number | null) => ({
      id, meal_timestamp, total_protein, total_carbs: 40, total_fat: 10, total_calories: 330,
      items: [{ name: 'private meal narrative' }],
    })
    rows.meals = [
      meal('private-meal-first', '2026-10-18T06:00:00.000Z', 20),
      meal('private-meal-incomplete', '2026-10-19T00:00:00.000Z', null),
      meal('previous-local-day', '2026-10-18T05:59:59.999Z', 500),
      meal('next-local-day', '2026-10-19T06:00:00.000Z', 500),
    ]
    const { client, traces, writes, updateDraft } = await connect({ rows, storeDrafts: true })
    rows.meals.push({ ...meal('foreign-meal', '2026-10-18T12:00:00.000Z', 900), user_id: other })
    const saved = structuredClone(rows)
    try {
      const input = { tzOffset, expectedLocalDate: localDate, expectedCheckInRevision: checkInRevision, previewOnly: true }
      const response = await client.callTool(prepare(input))
      expect(response.isError).not.toBe(true)
      expect(response.structuredContent).toMatchObject({ status: 'ready', evidence: {
        whoopRecovery: { storedDate: '2026-10-18', sourceDateBasis: 'UTC', status: 'stale', recoveryScore: 71,
          usableAsCurrent: false, advisoryOnly: true, athleteCoverage: 'unknown',
          dateMeaning: 'legacy_ingest_calendar_label_not_verified_measurement_day' },
        nutrition: { date: localDate, status: 'partial', mealCount: 2, intakeCoverage: 'unknown',
          loggedTotals: { protein: 20, carbs: 40, fat: 10, calories: 330 } },
      } })
      const packet = response.structuredContent as unknown as ReadyEvidence
      const modelText = JSON.stringify(response.structuredContent)
      expect(modelText.length).toBeLessThanOrEqual(COACHING_CONTEXT_MAX_CHARACTERS)
      expect(response.content).toEqual([{ type: 'text', text: modelText }])
      expect(modelText).not.toMatch(/private-meal|private meal narrative|foreign-meal|token-id-only|recovery-one|vendor-sleep|lastSyncAt|storageCreatedAt|ageMs|private workout narrative/)
      expect(response._meta?.sessionDraft).toBeUndefined()
      const mealReads = traces.filter(trace => trace.table === 'meals')
      expect(mealReads.length).toBeGreaterThan(0)
      for (const read of mealReads) expect(read.filters).toContainEqual(['user_id', owner])

      vi.setSystemTime('2026-10-19T00:14:53.447Z')
      expect((await prepareReady(client, input)).contextId).toBe(packet.contextId)
      const draft = validDraft(packet.evidence.goals[0].id)
      const shown = await client.callTool(show(packet.contextId, draft))
      expect(shown.structuredContent).toMatchObject({ status: 'validated', savedToToday: false })
      expect(shown._meta?.sessionDraft).toMatchObject({ title: draft.title })
      expect(JSON.stringify(shown.content)).not.toContain(draft.title)
      expect((await client.callTool(save(packet.contextId, draft))).isError).toBe(true)
      expect(rows).toEqual(saved)

      rows.meals[1].total_protein = 10
      const corrected = await prepareReady(client, input)
      expect(corrected.evidence).toMatchObject({ nutrition: { status: 'available', mealCount: 2,
        loggedTotals: { protein: 30 }, intakeCoverage: 'unknown' } })
      expect(corrected.contextId).not.toBe(packet.contextId)
      expect((await client.callTool(show(packet.contextId, draft))).isError).toBe(true)
      rows.meals = []
      const empty = await prepareReady(client, input)
      expect(empty.evidence).toMatchObject({ nutrition: { date: localDate, status: 'no_records', mealCount: 0,
        loggedTotals: null, intakeCoverage: 'unknown' } })
      expect(empty.contextId).not.toBe(corrected.contextId)
      expect(writes).not.toHaveBeenCalled()
      expect(updateDraft).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('keeps failed meal reads distinct from an empty log and suppresses future recovery scores', async () => {
    vi.stubEnv('SOCIUS_MCP_ACTIVITY_UI_ENABLED', 'true')
    const rows = seedRows()
    rows.whoop_recovery[0].date = '2026-10-20'
    const { client, writes } = await connect({ rows, failTable: 'meals' })
    try {
      const prepared = await prepareReady(client)
      expect(prepared.evidence).toMatchObject({
        nutrition: { date: localDate, status: 'unavailable', mealCount: null, loggedTotals: null, intakeCoverage: 'unknown' },
        whoopRecovery: { status: 'future', recoveryScore: null, usableAsCurrent: false, advisoryOnly: true },
      })
      expect(JSON.stringify(prepared)).not.toContain('private provider detail')
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('omits nutrition when disabled and requires fresh evidence after plan supersession or a new check-in revision', async () => {
    vi.stubEnv('SOCIUS_MCP_ACTIVITY_UI_ENABLED', 'false')
    const rows = seedRows()
    rows.coach_daily_checkins[0].check_in_revision = checkInRevision
    const { client, writes, traces } = await connect({ rows })
    try {
      const original = await prepareReady(client)
      expect(original.evidence).not.toHaveProperty('nutrition')
      expect(traces.some(trace => trace.table === 'meals' && trace.columns.includes('total_protein'))).toBe(false)
      expect(original.evidence).toMatchObject({ acceptedSession: { planId: 'accepted-one', sessions: [{ id: 'session-one' }] } })
      const draft = validDraft(original.evidence.goals[0].id)
      const previous = rows.training_plan_versions[0]
      rows.training_plan_versions.push({ ...previous, id: 'accepted-two', version: 2,
        created_at: '2026-10-18T18:00:00.000Z', accepted_at: '2026-10-18T18:00:00.000Z' })
      previous.status = 'superseded'
      rows.training_programs[0].active_plan_version_id = 'accepted-two'
      rows.prescribed_sessions.push({ ...rows.prescribed_sessions[0], id: 'session-two', plan_version_id: 'accepted-two',
        prescription: { format: 'legacy', title: 'Replacement session', exactSavedLoad: 12 } })
      const superseded = await client.callTool(show(original.contextId, draft))
      expect(superseded.isError).toBe(true)
      expect(superseded._meta?.sessionDraft).toBeUndefined()
      const current = await prepareReady(client)
      expect(current.contextId).not.toBe(original.contextId)
      expect(current.evidence).toMatchObject({ acceptedSession: { planId: 'accepted-two', sessions: [
        { id: 'session-two', prescription: { title: 'Replacement session' } },
      ] } })
      expect(JSON.stringify(current.evidence)).not.toContain('Saved easy session')
      rows.coach_daily_checkins[0].check_in_revision = '10000000-0000-4000-8000-000000000008'
      const changed = await client.callTool(show(current.contextId, draft))
      expect(changed.isError).toBe(true)
      expect(changed._meta?.sessionDraft).toBeUndefined()
      expect((await prepareReady(client)).contextId).not.toBe(current.contextId)
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('keeps the evidence binding stable after reconnect and rejects it after a saved correction', async () => {
    const { client, openClient, rows, writes } = await connect()
    try {
      const prepared = await prepareReady(client)
      vi.setSystemTime('2026-10-19T00:14:53.447Z')
      const freshClient = await openClient()
      try {
        expect((await prepareReady(freshClient)).contextId).toBe(prepared.contextId)
      } finally { await freshClient.close() }
      rows.workouts[2] = { ...rows.workouts[2], capture_revision: 2, updated_at: '2026-10-19T00:14:00.000Z' }
      const expired = await client.callTool(show(prepared.contextId, validDraft(prepared.evidence.goals[0].id)))
      expect(expired.isError).toBe(true)
      expect(expired._meta?.sessionDraft).toBeUndefined()
      const fresh = await client.callTool(prepare())
      expect(fresh.structuredContent).toMatchObject({ status: 'ready', contextId: expect.any(String), evidence: { workouts: expect.arrayContaining([
        expect.objectContaining({ id: latestWorkout, revision: 2 }),
      ]) } })
      expect(fresh.structuredContent).not.toMatchObject({ contextId: prepared.contextId })
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('uses updated coaching declarations in a fresh draft and keeps the accepted session as saved', async () => {
    const { client, openClient, rows, writes } = await connect()
    try {
      const previous = await prepareReady(client)
      const updatedIntent = intent()
      updatedIntent.outcomes[0].goal.statement = 'Build back toward a comfortable 5000 meter run'
      const replacements = {
        training_intent: updatedIntent,
        available_equipment: { equipment: 'Adjustable dumbbells and a bench', resolvedEquipmentIds: ['dumbbell', 'bench'] },
        training_constraints: { constraints: 'No running while I recover from my reported ankle injury', constraintKinds: ['no_running'] },
        exercise_preferences: { schemaVersion: 1, state: 'specified', entries: [
          { athleteWording: 'I prefer step-ups', target: { kind: 'unresolved' } },
          { athleteWording: 'I prefer to skip burpees', target: { kind: 'unresolved' } },
        ] },
      }
      const savedPlan = structuredClone(rows.training_plan_versions)
      const savedSessions = structuredClone(rows.prescribed_sessions)
      for (const [key, content] of Object.entries(replacements)) {
        const current = rows.coach_memories.find(row => row.memory_key === key)!
        current.status = 'superseded'
        rows.coach_memories.push({ ...current, id: `new-${key}`, version: 2, status: 'confirmed', content })
      }
      const fresh = await openClient()
      try {
        expect((await fresh.callTool(prepare())).structuredContent).toMatchObject({ status: 'ready', evidence: {
          goals: [expect.objectContaining({ statement: updatedIntent.outcomes[0].goal.statement, source: { id: 'new-training_intent', version: 2 } })],
          requirements: {
            available_equipment: { value: replacements.available_equipment, source: { version: 2 } },
            training_constraints: { value: replacements.training_constraints, source: { version: 2 } },
            exercise_preferences: { value: replacements.exercise_preferences, source: { version: 2 } },
          },
          acceptedSession: { planId: 'accepted-one' },
        } })
        expect((await fresh.callTool(show(previous.contextId, validDraft(previous.evidence.goals[0].id)))).isError).toBe(true)
      } finally { await fresh.close() }
      expect(rows.training_plan_versions).toEqual(savedPlan)
      expect(rows.prescribed_sessions).toEqual(savedSessions)
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('requires a review when a confirmed training restriction reaches its review date', async () => {
    const { client, rows, writes } = await connect()
    try {
      const previous = await prepareReady(client)
      const restriction = rows.coach_memories.find(row => row.memory_key === 'training_constraints')!
      restriction.content = { constraints: 'No overhead lifting', constraintKinds: ['no_overhead'] }
      restriction.review_after = '2026-10-18T22:30:00.000Z'
      expect((await client.callTool(prepare())).structuredContent).toMatchObject({ status: 'review_required',
        message: expect.stringContaining('saved training restrictions') })
      expect((await client.callTool(show(previous.contextId, validDraft(previous.evidence.goals[0].id)))).isError).toBe(true)
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('rejects a prepared draft after the athlete’s date rolls over', async () => {
    const { client, writes } = await connect()
    try {
      const prepared = await prepareReady(client)
      vi.setSystemTime('2026-10-19T06:00:01.000Z')
      const result = await client.callTool(show(prepared.contextId, validDraft(prepared.evidence.goals[0].id)))
      expect(result.isError).toBe(true)
      expect(result._meta?.sessionDraft).toBeUndefined()
      expect((await client.callTool(prepare())).structuredContent).toMatchObject({ status: 'needs_input' })
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('includes a completed workout on the end date and binds the current same-day assessment', async () => {
    const rows = seedRows(), todayWorkout = '10000000-0000-4000-8000-000000000026'
    rows.workouts.push(workout(todayWorkout, localDate))
    const { client, writes } = await connect({ rows })
    try {
      const ready = await client.callTool(prepare())
      expect(ready.structuredContent).toMatchObject({ status: 'ready', evidence: { alreadyTrainedToday: true,
        workouts: expect.arrayContaining([expect.objectContaining({ id: todayWorkout, date: localDate })]),
      } })
      const prepared = ready.structuredContent as unknown as ReadyEvidence
      rows.coach_daily_checkins[0].fatigue = 'higher'
      const expired = await client.callTool(show(prepared.contextId, validDraft(prepared.evidence.goals[0].id)))
      expect(expired.isError).toBe(true)
      expect(expired._meta?.sessionDraft).toBeUndefined()
      expect((await client.callTool(prepare())).structuredContent).toMatchObject({ status: 'ready', evidence: {
        checkIn: { fatigue: 'higher' }, checkInScale: 'relative-to-usual',
      } })
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('binds exact 1-to-5 ratings even when a correction leaves the old relative answers unchanged', async () => {
    const rows = seedRows()
    Object.assign(rows.coach_daily_checkins[0], {
      stress: 'higher', fatigue: 'lower', sleep: 'better', soreness: 'usual', motivation: 'higher',
      stress_rating: 1, fatigue_rating: 4, sleep_rating: 5, soreness_rating: 3, motivation_rating: 5,
    })
    const { client, writes } = await connect({ rows })
    try {
      const prepared = await prepareReady(client)
      expect(prepared.evidence).toMatchObject({
        checkInScale: '1-to-5', checkIn: { stress: 1, fatigue: 4, sleep: 5, soreness: 3, motivation: 5 },
      })
      rows.coach_daily_checkins[0].stress_rating = 2
      const old = await client.callTool(show(prepared.contextId, validDraft(prepared.evidence.goals[0].id)))
      expect(old.isError).toBe(true)
      expect(old._meta?.sessionDraft).toBeUndefined()
      const fresh = await prepareReady(client)
      expect(fresh.contextId).not.toBe(prepared.contextId)
      expect(fresh.evidence).toMatchObject({ checkInScale: '1-to-5', checkIn: { stress: 2 } })
      const shown = await client.callTool(show(fresh.contextId, validDraft(fresh.evidence.goals[0].id)))
      expect(shown.structuredContent).toMatchObject({ status: 'validated' })
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it.each(['missing-check-in', 'no-history', 'no-goal'])('requests input for %s', async missing => {
    const rows = seedRows()
    if (missing === 'missing-check-in') rows.coach_daily_checkins = [{ ...rows.coach_daily_checkins[0], local_date: '2026-10-17' }]
    if (missing === 'no-history') rows.workouts = []
    if (missing === 'no-goal') rows.coach_memories = rows.coach_memories.filter(row => row.kind !== 'goal')
    const { client, writes } = await connect({ rows })
    try {
      const result = await client.callTool(prepare())
      expect(result.structuredContent).toMatchObject({ status: 'needs_input', workflowVersion: version, message: expect.any(String) })
      expect(result.structuredContent ?? {}).not.toHaveProperty('contextId')
      expect(result._meta?.sessionDraft).toBeUndefined()
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it.each(['coach_daily_checkins', 'workouts', 'coach_weekly_reviews', 'coach_checkins'])('reports an unavailable %s read without producing a draft', async failTable => {
    const { client, writes } = await connect({ failTable })
    try {
      const result = await client.callTool(prepare())
      expect(result.structuredContent).toMatchObject({ status: 'unavailable', workflowVersion: version, message: expect.any(String) })
      expect(result.structuredContent ?? {}).not.toHaveProperty('contextId')
      expect(result._meta?.sessionDraft).toBeUndefined()
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('retains a usable partial history and discloses that logging coverage is unknown', async () => {
    const rows = seedRows()
    rows.workouts.push({ ...workout('10000000-0000-4000-8000-000000000025', '2026-10-05'), blocks: null })
    const { client, writes } = await connect({ rows })
    try {
      const result = await client.callTool(prepare())
      expect(result.structuredContent).toMatchObject({ status: 'ready', evidence: {
        historyCoverage: { complete: false, athleteCoverage: 'unknown' },
        workouts: expect.arrayContaining([expect.objectContaining({ id: latestWorkout })]),
      } })
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it.each(['pause_review', 'recover'] as const)('preserves a stored %s safety hold after unrelated context changes', async action => {
    const { client, rows, writes } = await connect()
    try {
      const ready = await prepareReady(client)
      seedCanonicalReview(rows, action)
      const prepared = await client.callTool(prepare())
      expect(prepared.structuredContent).toMatchObject({ status: 'review_required', workflowVersion: version,
        message: 'Review your saved plan before drafting a session.' })
      expect(prepared.structuredContent ?? {}).not.toHaveProperty('contextId')
      const shown = await client.callTool(show(ready.contextId, validDraft(ready.evidence.goals[0].id)))
      expect(shown.isError).toBe(true)
      expect(shown._meta?.sessionDraft).toBeUndefined()
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('allows a daily draft despite a stale routine weekly review and cached routine review notice', async () => {
    const rows = seedRows()
    seedCanonicalReview(rows, 'continue')
    seedRoutineReviewNotice(rows)
    const { client, traces, writes } = await connect({ rows })
    try {
      const prepared = await client.callTool(prepare())
      expect(prepared.structuredContent).toMatchObject({ status: 'ready', workflowVersion: version, evidence: {
        hasPlannedSession: true, acceptedSession: { planId: 'accepted-one',
          sessions: [{ status: 'planned', prescription: { title: 'Saved easy session' } }] },
      } })
      expect(prepared.structuredContent).not.toHaveProperty('evidence.acceptedSession.review')
      const result = prepared.structuredContent as unknown as ReadyEvidence
      seedCanonicalReview(rows, 'continue', '2026-10-18T12:00:00.000Z')
      const shown = await client.callTool(show(result.contextId, validDraft(result.evidence.goals[0].id)))
      expect(shown.structuredContent).toMatchObject({ status: 'validated' })
      expect(traces.some(trace => trace.table === 'recommendation_refresh_state' || trace.table === 'recommendations')).toBe(false)
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it('allows a new session draft when there is no accepted plan', async () => {
    const rows = seedRows()
    rows.training_programs = []
    const { client, writes } = await connect({ rows })
    try {
      const prepared = await client.callTool(prepare())
      expect(prepared.structuredContent).toMatchObject({ status: 'ready', evidence: {
        daySchedule: 'unscheduled', hasPlannedSession: false, acceptedSession: { planId: null, sessions: [] },
      } })
      const result = prepared.structuredContent as unknown as ReadyEvidence
      const shown = await client.callTool(show(result.contextId, { ...validDraft(result.evidence.goals[0].id), planUse: 'new' }))
      expect(shown.structuredContent).toMatchObject({ status: 'validated' })
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it.each([{ oversized: false }, { oversized: true }])('previews and saves scheduled rest (oversized context: $oversized)', async ({ oversized }) => {
    vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
    const rows = seedRows()
    rows.coach_daily_checkins[0].check_in_revision = checkInRevision
    const { plan, intent } = reviewedRollingWeek('2026-10-12')
    expect(plan.windowEnd).toBe(localDate)
    expect(plan.scheduledSessions.some(session => session.scheduledDate === localDate)).toBe(false)
    Object.assign(rows.training_plan_versions[0], {
      intent, plan_mode: 'rolling_weekly', window_start: plan.windowStart, window_end: plan.windowEnd,
      input_snapshot: { reviewedExecutionStorage: 'reviewed_execution_slots_v1' },
    })
    rows.coach_effective_prescribed_sessions = plan.scheduledSessions.map((session, index) => ({
      id: `effective-${index}`, program_id: 'program-one', plan_version_id: 'accepted-one',
      execution_plan_version_id: 'accepted-one', week_number: 1, session_index: index + 1,
      scheduled_date: session.scheduledDate, prescription: session.prescription, status: 'planned',
      completed_workout_id: null, completion_contract_version: null, has_reports: false,
    }))
    const { client, openClient, updateDraft, writes } = await connect({ rows, storeDrafts: true })
    try {
      if (oversized) {
        const readContext = () => client.callTool({ name: 'get_coaching_context', arguments: { tzOffset, days: 28 } })
        const baseline = await readContext()
        expect(baseline.isError).not.toBe(true)
        expect(baseline.structuredContent).toHaveProperty('context')
        const { context } = baseline.structuredContent as { context: unknown }
        const baselineSize = JSON.stringify(context).length
        rows.user_profiles[0].fitness_goals = 'x'.repeat(COACHING_CONTEXT_MAX_CHARACTERS - baselineSize + 100)
        const rejected = await readContext()
        expect(rejected).toMatchObject({ isError: true, content: [{ text: 'Coaching context exceeds the bounded response budget' }] })
      }
      const prepared = await prepareReady(client, { tzOffset, expectedLocalDate: localDate, expectedCheckInRevision: checkInRevision, previewOnly: true })
      expect(prepared.evidence).toMatchObject({
        daySchedule: 'scheduled_rest', hasPlannedSession: false,
        window: { startsOn: '2026-09-21', endsOn: localDate },
        acceptedSession: { planId: 'accepted-one', sessions: [] },
      })
      const draft = validDraft(prepared.evidence.goals[0].id)
      const wrong = await client.callTool(show(prepared.contextId, { ...draft, dayType: 'training' }))
      expect(wrong.isError).toBe(true)
      expect(wrong._meta?.sessionDraft).toBeUndefined()

      const rest = { ...draft, title: 'Keep the scheduled rest day', objective: 'Recover for the next planned session.',
        dayType: 'rest', warmUp: [], mainWork: [] }
      const hiddenTraining = await client.callTool(show(prepared.contextId, { ...rest, mainWork: draft.mainWork }))
      expect(hiddenTraining.isError).toBe(true)
      const shownRest = await client.callTool(show(prepared.contextId, rest))
      expect(shownRest.structuredContent).toMatchObject({ status: 'validated', date: localDate, savedToToday: false })
      expect(shownRest._meta?.sessionDraft).toMatchObject({
        dayType: 'rest', daySchedule: 'scheduled_rest', planUse: 'follow', warmUp: [], mainWork: [],
      })

      const recovery = { ...rest, dayType: 'recovery',
        mainWork: [{ activity: 'Easy walk', dose: '10 min', effort: 'Comfortable', rest: 'As needed' }] }
      const shownRecovery = await client.callTool(show(prepared.contextId, recovery))
      expect(shownRecovery.structuredContent).toMatchObject({ status: 'validated' })
      expect(shownRecovery._meta?.sessionDraft).toMatchObject({ dayType: 'recovery', daySchedule: 'scheduled_rest' })
      expect(updateDraft).not.toHaveBeenCalled()

      const actionable = await prepareReady(client, { tzOffset, expectedLocalDate: localDate, expectedCheckInRevision: checkInRevision })
      const saved = await client.callTool(save(actionable.contextId, rest))
      expect(saved.structuredContent).toMatchObject({ status: 'validated', date: localDate, savedToToday: true })
      expect(updateDraft).toHaveBeenCalledTimes(1)
      expect(writes).not.toHaveBeenCalled()

      const reopened = await openClient()
      try {
        const today = await reopened.callTool(readToday())
        expect(today._meta?.today).toMatchObject({
          date: localDate, schedule: { status: 'rest' }, sessionDraftStatus: 'saved', sessionDraft: shownRest._meta?.sessionDraft,
        })
      } finally { await reopened.close() }
    } finally { await client.close() }
  })

  it('warns Today and invalidates an earlier preview after concerning feedback on a carried execution slot', async () => {
    const { rows, report } = carriedWeek()
    const { client, openClient, writes, updateDraft } = await connect({ rows })
    try {
      const pending = await prepareReady(client, { tzOffset, previewOnly: true })
      const rest = { ...validDraft(pending.evidence.goals[0].id), title: 'Keep the scheduled rest day',
        objective: 'Recover for the next planned session.', dayType: 'rest', warmUp: [], mainWork: [] }
      const preview = show(pending.contextId, rest)
      expect((await client.callTool(preview)).structuredContent).toMatchObject({ status: 'validated' })
      rows.coach_checkins = [report]
      seedCanonicalReview(rows, 'continue', '2026-10-18T12:00:00.000Z')
      const saved = structuredClone(rows)
      const reopened = await openClient()
      try {
        const today = await reopened.callTool(readToday())
        expect(today._meta?.today).toMatchObject({ workoutRecommendation: { reviewBeforeTraining: true } })
        const blocked = await reopened.callTool(prepare())
        expect(blocked.structuredContent).toMatchObject({ status: 'review_required', message: expect.stringContaining('concerning pain') })
        expect(blocked.structuredContent).not.toHaveProperty('contextId')
        const stale = await reopened.callTool(preview)
        expect(stale.isError).toBe(true)
        expect(stale._meta?.sessionDraft).toBeUndefined()
        for (const result of [today, blocked, stale]) {
          expect(JSON.stringify(result)).not.toContain(report.responses.note)
          expect(JSON.stringify(result)).not.toContain(report.id)
        }
        expect(rows).toEqual(saved)
        expect(writes).not.toHaveBeenCalled()
        expect(updateDraft).not.toHaveBeenCalled()
      } finally { await reopened.close() }
    } finally { await client.close() }
  })

  it('excludes foreign, superseded and same-day sessions and binds each carried ID to its own execution plan', async () => {
    const { rows, report } = carriedWeek()
    const slots = rows.coach_effective_prescribed_sessions
    expect(slots.length).toBeGreaterThan(1)
    slots[1].execution_plan_version_id = 'second-execution'
    slots.push({ ...slots[0], id: 'retired-slot', plan_version_id: 'superseded-plan' })
    rows.prescribed_sessions.push({ ...slots[0], id: 'same-day-other', plan_version_id: report.plan_version_id })
    rows.coach_checkins = [
      { ...report, id: 'foreign-owner', user_id: other },
      { ...report, id: 'foreign-program', program_id: 'another-program' },
      { ...report, id: 'superseded', prescribed_session_id: 'retired-slot' },
      { ...report, id: 'same-day', prescribed_session_id: 'same-day-other' },
      { ...report, id: 'wrong-plan', plan_version_id: 'second-execution' },
      { ...report, id: 'wrong-slot', prescribed_session_id: slots[1].id },
      { ...report, id: 'unrelated', plan_version_id: 'unrelated-plan' },
      { ...report, id: 'wrong-type', checkin_type: 'daily' },
    ]
    const { db, traces, writes } = contextClient(rows)
    const read = () => readActivePlanSafety(db, owner, 'program-one', 'accepted-one', clock)
    expect(await read()).toEqual({ status: 'clear' })
    expect(traces.every(trace => trace.limit <= 15 && trace.filters.some(([key, value]) => key === 'user_id' && value === owner))).toBe(true)
    expect(traces.filter(trace => trace.table === 'coach_checkins')).toHaveLength(3)
    rows.coach_checkins.push({ ...report, created_at: '2026-10-17T17:00:00.000Z' })
    expect(await read()).toEqual({ status: 'hold', reason: 'concerning_feedback' })
    expect(writes).not.toHaveBeenCalled()
  })

  it.each(['plan read', 'slot read', 'unknown count', 'missing slot', 'foreign slot', 'changed prescription', 'bad feedback', 'carried read'])(
    'fails closed without disclosing unavailable carried execution evidence for %s', async failure => {
      const { rows, report } = carriedWeek()
      rows.coach_checkins = [report]
      const slots = rows.coach_effective_prescribed_sessions
      if (failure === 'missing slot') slots.pop()
      if (failure === 'foreign slot') slots[0].user_id = other
      if (failure === 'changed prescription') slots[0].prescription = { title: 'Different work' }
      if (failure === 'bad feedback') rows.coach_checkins[0].responses = { ...report.responses, sessionRpe: 11 }
      const { db, writes } = contextClient(rows, {
        failTable: failure === 'plan read' ? 'training_plan_versions' : failure === 'slot read' ? 'coach_effective_prescribed_sessions' : undefined,
        unknownCountTable: failure === 'unknown count' ? 'coach_effective_prescribed_sessions' : undefined,
        foreignRows: failure === 'foreign slot',
        onRead: (table, read) => {
          if (failure === 'carried read' && table === 'coach_checkins' && read === 2) throw new Error('private provider detail')
        },
      })
      expect(await readActivePlanSafety(db, owner, 'program-one', 'accepted-one', clock)).toEqual({ status: 'unavailable' })
      expect(writes).not.toHaveBeenCalled()
    },
  )

  it('preserves direct concerning feedback when the reviewed execution projection is unavailable', async () => {
    const { rows } = carriedWeek()
    seedConcerningFeedback(rows, '2026-10-17T12:00:00.000Z')
    const { db, writes } = contextClient(rows, { failTable: 'coach_effective_prescribed_sessions' })
    expect(await readActivePlanSafety(db, owner, 'program-one', 'accepted-one', clock))
      .toEqual({ status: 'hold', reason: 'concerning_feedback' })
    expect(writes).not.toHaveBeenCalled()
  })

  it.each(['pause_review', 'recover', 'replacement'] as const)('rechecks %s after the carried feedback read', async change => {
    const { rows, report } = carriedWeek()
    rows.coach_checkins = [report]
    const { db, writes } = contextClient(rows, { onRead: (table, read) => {
      if (table !== 'coach_checkins' || read !== 2) return
      if (change === 'replacement') rows.training_programs[0].active_plan_version_id = 'accepted-two'
      else seedCanonicalReview(rows, change)
    } })
    expect(await readActivePlanSafety(db, owner, 'program-one', 'accepted-one', clock)).toEqual(
      change === 'replacement' ? { status: 'unavailable' } : { status: 'hold', reason: change },
    )
    expect(writes).not.toHaveBeenCalled()
  })

  it('blocks concerning feedback even after a newer ordinary plan review', async () => {
    const rows = seedRows()
    seedCanonicalReview(rows, 'continue')
    const { client, writes } = await connect({ rows })
    try {
      const pending = await prepareReady(client)
      seedConcerningFeedback(rows, '2026-10-17T12:00:00.000Z')
      expect((await client.callTool(prepare())).structuredContent).toMatchObject({ status: 'review_required',
        message: expect.stringContaining('concerning pain') })
      expect((await client.callTool(show(pending.contextId, validDraft(pending.evidence.goals[0].id)))).isError).toBe(true)

      seedCanonicalReview(rows, 'continue', '2026-10-18T12:00:00.000Z')
      expect((await client.callTool(prepare())).structuredContent).toMatchObject({ status: 'review_required',
        message: expect.stringContaining('concerning pain') })
      expect(writes).not.toHaveBeenCalled()
    } finally { await client.close() }
  })

  it.each([
    { change: 'pause review', status: 'review_required', apply: (rows: ContextRows) => seedCanonicalReview(rows, 'pause_review') },
    { change: 'recover review', status: 'review_required', apply: (rows: ContextRows) => seedCanonicalReview(rows, 'recover') },
    { change: 'accepted base', status: 'unavailable', apply: (rows: ContextRows) => {
      rows.training_programs[0].active_plan_version_id = 'accepted-two'
    } },
  ])('rechecks a concurrent $change after reading concerning feedback', async ({ status, apply }) => {
    const rows = seedRows()
    const prepareClient = await connect({ rows, onSafetyFeedbackRead: () => apply(rows) })
    try {
      expect((await prepareClient.client.callTool(prepare())).structuredContent).toMatchObject({ status })
      expect(prepareClient.writes).not.toHaveBeenCalled()
    } finally { await prepareClient.client.close() }

    const displayRows = seedRows()
    let changeEnabled = false
    const displayClient = await connect({ rows: displayRows, onSafetyFeedbackRead: () => {
      if (changeEnabled) apply(displayRows)
    } })
    try {
      const pending = await prepareReady(displayClient.client)
      changeEnabled = true
      const shown = await displayClient.client.callTool(show(pending.contextId, validDraft(pending.evidence.goals[0].id)))
      expect(shown.isError).toBe(true)
      expect(shown._meta?.sessionDraft).toBeUndefined()
      expect(displayClient.writes).not.toHaveBeenCalled()
    } finally { await displayClient.client.close() }
  })
})
