import { CoachingContextError, contextObject, type ContextRow } from './coaching-context'
import { assertVerifiedContextPrincipal, type AuthorizeContextRequest, type ContextToolPolicy } from './coaching-context-tool'
import { validatePlanningIntent } from './planning-intent'
import { stableStringify } from './rolling-weekly-contracts'

const keys = ['training_intent', 'primary_goal', 'training_constraints'] as const
const uuid = { type: 'string', pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' }
const isUuid = (value: unknown): value is string => typeof value === 'string' && new RegExp(uuid.pattern).test(value)
const object = (properties: Record<string, object>) => ({
  type: 'object' as const, properties, required: Object.keys(properties), additionalProperties: false,
})
const versions = { training_intent: 3, primary_goal: 6, training_constraints: 21 }
const revision = (key: typeof keys[number]) => object({ id: uuid, version: { const: versions[key] }, status: { const: 'confirmed' } })
const opening = 'APEX Austin on March 20, 2027'
const clause = '30+ high-handle trap-bar deadlift reps at 405 lb in 60 seconds'
const statement = `APEX Austin, March 20, 2027. Pull ${clause}. Athlete-reported simulation baseline of 23 reps.`

export const correctLinkedCoachingGoalTool = {
  name: 'correct_linked_coaching_goal',
  description: `Only on explicit athlete request, apply this fixed APEX Pull correction to the linked intent and legacy goal together. ${statement} Read get_coaching_profile first and copy the three confirmed expected revisions exactly. The baseline remains unverified. No accepted plans change.`,
  inputSchema: object({ requestId: uuid, expected: object(Object.fromEntries(keys.map(key => [key, revision(key)]))) }),
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
}
export const linkedCoachingGoalInstructions = ' Use correct_linked_coaching_goal only for the approved fixed APEX Pull correction with a stable request UUID. Retry uncertain outcomes with identical arguments. Read back both current goals via get_coaching_profile and get_coaching_context. Dated accepted plans retain their original goals.'

function exact(value: unknown, fields: readonly string[]): value is ContextRow {
  return contextObject(value) && fields.length === Object.keys(value).length && fields.every(key => Object.hasOwn(value, key))
}
function parse(input: unknown) {
  const invalid = () => new CoachingContextError(400, 'Copy the three confirmed revisions from get_coaching_profile for the fixed APEX correction.')
  if (!exact(input, ['requestId', 'expected']) || !isUuid(input.requestId) || !exact(input.expected, keys)) throw invalid()
  for (const key of keys) {
    const seen = input.expected[key]
    if (!exact(seen, revision(key).required) || !isUuid(seen.id) || seen.status !== 'confirmed') throw invalid()
    if (seen.version !== versions[key]) throw changed()
  }
  return { requestId: input.requestId, expected: input.expected as Record<typeof keys[number], { id: string; version: number }> }
}

function changed() {
  return new CoachingContextError(409, 'The profile does not match the approved APEX correction. Review the current goals before changing anything.')
}

// Read the exact historical bases by ID so replay still verifies the original pair after later edits.
// SQL independently checks currency for new saves and permits no caller-supplied content.
async function reviewedPair({ db, principal }: Awaited<ReturnType<AuthorizeContextRequest>>, { expected }: ReturnType<typeof parse>) {
  const { data, error } = await db.from('coach_memories').select('id,user_id,memory_key,version,content')
    .eq('user_id', principal.subject).in('id', keys.map(key => expected[key].id)).limit(keys.length)
  if (error || !Array.isArray(data)) throw new CoachingContextError(503, 'Unable to read the reviewed profile. No save attempted.')
  const previous = (key: typeof keys[number]) => {
    const row = data.find(r => r.user_id === principal.subject && r.memory_key === key
      && r.id === expected[key].id && r.version === versions[key])
    if (!row || !contextObject(row.content)) throw changed()
    return row.content
  }
  const { constraints } = previous('training_constraints')
  if (typeof constraints !== 'string' || !/\bAPEX Austin\b/.test(constraints)) throw changed()
  const legacy = previous('primary_goal')
  const original = validatePlanningIntent(previous('training_intent'))
  if (!original.ok || typeof legacy.goal !== 'string') throw changed()
  const intent = structuredClone(original.value)
  const event = intent.event
  if (!event) throw changed()
  const oldOpening = event.name.split(' — ')[0]
  const oldClause = '20+ trap-bar reps at 405 lb'
  const item = intent.outcomes.find(outcome => outcome.goal.id === 'goal:apex-pull')
  const target = item?.goal.target
  const binding = item?.binding
  const context = binding?.assessmentContext
  if (!item || !event.goalIds.includes(item.goal.id) || event.date !== null || !event.name.startsWith(oldOpening + ' — ')
    || !/^APEX near my [1-9][0-9](st|nd|rd|th) birthday in April 2027$/.test(oldOpening)
    || !legacy.goal.startsWith('Prepare for ' + oldOpening + ' and ') || legacy.goal.split(oldOpening).length !== 2
    || !legacy.goal.includes(', ' + oldClause + ',') || legacy.goal.split(oldClause).length !== 2
    || ![/\bAPEX\b/i, /\b405\b/, /\bApril 2027\b/i, /\b2 minutes\b/i].every(pattern => pattern.test(item.goal.statement))
    || /straight.bar|500/i.test(item.goal.statement) || item.goal.targetDate !== null || item.goal.status !== 'active'
    || target?.metric.value !== 30 || target.metric.metricId !== 'strength.repetitions' || target.metric.unit !== 'repetitions'
    || target.comparison !== 'at_least' || target.assessmentDefinition.id !== 'strength.repetition_capacity'
    || target.protocol.id !== 'strength-repetition-capacity-standard' || item.baseline.status !== 'unknown'
    || item.capability.status !== 'unsupported' || item.capability.reason !== 'Competition trap-bar handle setup is unconfirmed.'
    || binding?.movementId !== 'barbell_deadlift' || binding.variation !== 'APEX trap-bar deadlift'
    || binding.equipmentIds.length || binding.distance !== null || context?.duration?.unit !== 's' || context.duration.value !== 120
    || context.repetitions !== null || context.techniqueModifiers.length || context.environmentModifiers.length
    || context.externalLoad?.unit !== 'lb' || context.externalLoad.value !== 405) throw changed()
  event.name = event.name.replace(oldOpening, opening)
  event.date = item.goal.targetDate = '2027-03-20'
  item.goal.statement = statement
  binding.variation = 'high-handle trap-bar deadlift'
  context.duration.value = 60
  item.capability.reason = 'No automated high-handle trap-bar assessment established.'
  if (!validatePlanningIntent(intent).ok) throw changed()
  return { intent, legacy: { ...legacy, goal: legacy.goal.replace(oldOpening, opening).replace(oldClause, clause) } }
}

function uncertain(): never {
  throw new CoachingContextError(503, 'Linked correction unconfirmed. Recover with the exact original requestId and arguments.')
}

function verify(data: unknown, subject: string, { requestId, expected }: ReturnType<typeof parse>,
  reviewed: Awaited<ReturnType<typeof reviewedPair>>) {
  if (!contextObject(data)) return uncertain()
  function read(row: unknown, key: 'training_intent' | 'primary_goal') {
    if (!contextObject(row) || !isUuid(row.id) || row.id === expected[key].id || row.version !== expected[key].version + 1
      || row.key !== key || row.userId !== subject || row.requestId !== requestId || !contextObject(row.content)
      || !contextObject(row.provenance) || row.provenance.correctedMemoryId !== expected[key].id
      || row.provenance.confirmedBy !== 'athlete' || typeof row.confirmedAt !== 'string' || !Number.isFinite(Date.parse(row.confirmedAt))) return uncertain()
    return { key, id: row.id, version: row.version, value: row.content, confirmedAt: row.confirmedAt }
  }
  const intent = read(data.training_intent, 'training_intent')
  const primary = read(data.primary_goal, 'primary_goal')
  const parsed = validatePlanningIntent(intent.value)
  if (!parsed.ok || intent.id === primary.id) return uncertain()
  reviewed.intent.confirmedAt = parsed.value.confirmedAt
  for (const outcome of reviewed.intent.outcomes) outcome.goal.source.confirmedAt = parsed.value.confirmedAt
  if (stableStringify(reviewed.intent) !== stableStringify(intent.value)
    || stableStringify(reviewed.legacy) !== stableStringify(primary.value)) return uncertain()
  return { saved: { requestId, training_intent: intent, primary_goal: primary } }
}

export function createCorrectLinkedCoachingGoalTool(authorize: AuthorizeContextRequest, policy: ContextToolPolicy) {
  return { async call(input: unknown) {
    const { db, principal } = await authorize()
    assertVerifiedContextPrincipal(principal, policy)
    const identity = await db.auth.getUser()
    if (identity.error || identity.data.user?.id !== principal.subject) throw new CoachingContextError(401, 'Authenticated subject mismatch')
    const request = parse(input)
    const reviewed = await reviewedPair({ db, principal }, request)
    let result
    try {
      result = await db.rpc('correct_linked_coaching_goal', {
        p_request_id: request.requestId, p_expected: request.expected,
      })
    } catch { return uncertain() }
    switch (result.error?.code) {
      case '40001': throw new CoachingContextError(409, 'Profile changed. Reread get_coaching_profile before reviewing the correction.')
      case '22023': throw new CoachingContextError(400, 'Correction or request identity does not match. Review the original request and both goals.')
      case '42501': throw new CoachingContextError(403, 'Linked goal correction unavailable for this owner.')
      case 'PT503': throw new CoachingContextError(503, 'Coaching saves are paused. Retry the original request after maintenance.')
    }
    if (result.error) return uncertain()
    const structuredContent = verify(result.data, principal.subject, request, reviewed)
    return { structuredContent, content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }], isError: false }
  } }
}
