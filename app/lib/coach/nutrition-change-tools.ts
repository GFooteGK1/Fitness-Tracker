import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import {
  localToday, matchesMeasurementWrite, measurementUuid, measurementValues, readOwnedMeasurement, saveOwnedMeasurement,
} from '../body-composition/measurements'
import { editableTargetFields, matchesTargetEdit, proposedTargets, readTargetsForEdit, saveOwnedTargetEdit } from '../nutrition-target-write'
import { CoachingContextError, contextObject } from './coaching-context'
import { assertVerifiedContextPrincipal, type AuthorizeContextRequest, type ContextToolPolicy } from './coaching-context-tool'
import { nutritionWriteResource } from './nutrition-write-card'

const lbInKg = 0.45359237
const proposalLifetimeMs = 15 * 60_000
const recoverForMs = 24 * 60 * 60_000
const number = { type: 'number' }
const uuid = { type: 'string', format: 'uuid' }
const timezone = { type: 'string', maxLength: 100 }
const date = { type: 'string', description: 'An exact YYYY-MM-DD date or today. Never infer an ambiguous date.' }
const bodyFat = { type: ['number', 'null'], description: 'Use an athlete-reported percentage. Omit if unmentioned. Use null only for unknown body fat on a new entry or an explicit request to remove a saved percentage.' }
const object = (properties: Record<string, object>, required: string[]) =>
  ({ type: 'object', properties, required, additionalProperties: false })
const weight = object({ value: number, unit: { type: 'string', enum: ['lb', 'kg'] } }, ['value', 'unit'])

export const previewSociusNutritionChangeTool = {
  name: 'preview_socius_nutrition_change',
  title: 'Review a Nutrition change',
  description: 'Review edits to existing macro targets or a specific weigh-in, or preview a new entry on request. For a clear new measurement use save_socius_weigh_in directly. Ask about ambiguous units, date, time zone or identity. Never use for advice, hypothetical changes or another person’s data. Do not set calories directly. Show the review card and ask the athlete to use Confirm and save. This tool does not save anything.',
  inputSchema: object({
    action: { type: 'string', enum: ['edit_targets', 'add_weigh_in', 'correct_weigh_in'] },
    patch: object(Object.fromEntries(editableTargetFields.map(field => [field, number])), []),
    measuredOn: date, timezone, weight, bodyFatPercent: bodyFat, id: uuid,
    changes: object({ measuredOn: date, timezone, weight, bodyFatPercent: bodyFat }, []),
  }, ['action']),
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  _meta: { ui: { resourceUri: nutritionWriteResource.uri, visibility: ['model'] } },
}

export const saveSociusWeighInTool = {
  name: 'save_socius_weigh_in',
  title: 'Log a new weigh-in',
  description: 'Save a new first-person measured weight directly, including a clear reply to a weigh-in prompt. Never use for goals, hypotheticals, other people, corrections or previews. Ask about missing units, date or time zone. Use the exact local measurement date, IANA timezone and a stable UUID per report. Retry only with identical arguments. Report success only for status saved.',
  inputSchema: object({ requestId: uuid, measuredOn: { type: 'string', format: 'date' }, timezone, weight, bodyFatPercent: bodyFat },
    ['requestId', 'measuredOn', 'timezone', 'weight']),
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  _meta: { ui: { visibility: ['model'] } },
}

export const confirmSociusNutritionChangeTool = {
  name: 'confirm_socius_nutrition_change',
  title: 'Save the reviewed Nutrition change',
  description: 'Called by the Nutrition review card after an athlete presses Confirm and save. Preserve the exact proposal for any retry.',
  inputSchema: object({ proposal: { type: 'string', maxLength: 4096 } }, ['proposal']),
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  _meta: { ui: { visibility: ['app'] } },
}

type TargetProposal = {
  kind: 'targets'
  expected: string
  values: NonNullable<ReturnType<typeof proposedTargets>>
}
type MeasurementProposal = {
  kind: 'measurement'
  id: string
  expected: string | null
  fields: NonNullable<ReturnType<typeof measurementValues>> & {
    measured_timezone: string | null
    weight_input_unit: 'lb' | 'kg' | null
  }
}
type Proposal = (TargetProposal | MeasurementProposal) & { owner: string; revision: string; expires: number }

function result(structuredContent: Record<string, unknown>) {
  return { structuredContent, content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }] }
}

function invalid(message: string): never {
  throw new CoachingContextError(400, message)
}

function only(value: Record<string, unknown>, keys: readonly string[]) {
  return Object.keys(value).every(key => keys.includes(key))
}

function measuredWeight(item: unknown) {
  if (!contextObject(item) || !only(item, ['value', 'unit']) || typeof item.value !== 'number' || !Number.isFinite(item.value)
    || (item.unit !== 'kg' && item.unit !== 'lb')) invalid('Specify a measured weight with an explicit lb or kg unit.')
  return { kg: item.unit === 'lb' ? item.value * lbInKg : item.value, unit: item.unit, display: item.value + ' ' + item.unit } as const
}

export function createNutritionChangeTools(authorize: AuthorizeContextRequest, policy: ContextToolPolicy, signingKey: string) {
  async function authorizeOwner() {
    const { principal, db } = await authorize()
    assertVerifiedContextPrincipal(principal, policy)
    const identity = await db.auth.getUser()
    if (identity.error || identity.data.user?.id !== principal.subject) throw new CoachingContextError(401, 'Authenticated subject mismatch')
    return { db, owner: principal.subject }
  }

  function signature(body: string) {
    return createHmac('sha256', signingKey).update('socius-nutrition-change-v1:').update(body).digest()
  }
  function issue(change: TargetProposal | MeasurementProposal, owner: string, revision: string,
    review: { title: string; lines: string[] }) {
    const payload: Proposal = { ...change, owner, revision, expires: Date.now() + proposalLifetimeMs }
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
    return {
      ...result({ status: 'proposed', review }),
      _meta: { nutritionProposal: body + '.' + signature(body).toString('base64url') },
    }
  }

  return {
    saveWeighIn: { async call(input: unknown) {
      const { db, owner } = await authorizeOwner()
      if (!contextObject(input) || !only(input, ['requestId', 'measuredOn', 'timezone', 'weight', 'bodyFatPercent'])
        || typeof input.requestId !== 'string' || !measurementUuid.test(input.requestId)
        || typeof input.timezone !== 'string') invalid('Supply a new weigh-in with its local date, time zone and request UUID.')
      const id = input.requestId.toLowerCase()
      const today = localToday(input.timezone)
      const measured = measuredWeight(input.weight)
      const values = measurementValues({ measuredOn: input.measuredOn, weightKg: measured.kg, bodyFatPercent: input.bodyFatPercent ?? null })
      if (!today || !values || values.measured_on > today) invalid('Supply a valid measurement and a nonfuture local date.')
      const fields = { ...values, measured_timezone: input.timezone, weight_input_unit: measured.unit }
      try {
        const saved = await saveOwnedMeasurement(db, owner, id, fields, null, id)
        if (saved.status === 'created' || saved.status === 'saved') return result({ status: 'saved', entry: saved.entry })
        return result({ status: 'conflict' })
      } catch {
        return result({ status: 'unconfirmed' })
      }
    } },
    preview: { async call(input: unknown) {
      const { db, owner } = await authorizeOwner()
      if (!contextObject(input)) invalid('Supply a Nutrition action and the proposed values.')
      const revision = randomUUID()
      if (input.action === 'edit_targets') {
        if (!only(input, ['action', 'patch']) || !contextObject(input.patch)
          || !only(input.patch, editableTargetFields) || !Object.keys(input.patch).length
          || Object.values(input.patch).some(value => typeof value !== 'number')) invalid('Supply only macro gram or tolerance changes.')
        const current = await readTargetsForEdit(db, owner)
        if (!current) throw new CoachingContextError(409, 'Set up your first macro targets on the web.')
        const values = proposedTargets(current.values, input.patch)
        if (!values) invalid('Enter valid positive macro grams and a tolerance from 0 to 100%.')
        const labels = { targetProtein: 'Protein', targetCarbs: 'Carbohydrates', targetFat: 'Fat',
          tolerancePct: 'Calorie tolerance', targetCalories: 'Calories' }
        const lines = [...editableTargetFields, 'targetCalories' as const].map(field => {
          const unit = field === 'tolerancePct' ? '%' : field === 'targetCalories' ? ' kcal' : ' g'
          const before = current.values[field]
          const after = values[field]
          return labels[field] + ' · ' + (before === after ? after + unit + ' (unchanged)' : before + unit + ' → ' + after + unit)
        })
        if (Object.keys(values).every(field => values[field as keyof typeof values] === current.values[field as keyof typeof values])) {
          invalid('The proposed targets match the saved targets.')
        }
        return issue({ kind: 'targets', expected: current.revision, values }, owner, revision, { title: 'Review daily macro targets', lines })
      }

      const correcting = input.action === 'correct_weigh_in'
      if (!correcting && input.action !== 'add_weigh_in') invalid('Choose a supported Nutrition action.')
      const changes = correcting ? input.changes : input
      if (!contextObject(changes) || (correcting
        ? !only(input, ['action', 'id', 'changes']) || !Object.keys(changes).length ||
          !only(changes, ['measuredOn', 'timezone', 'weight', 'bodyFatPercent'])
        : !only(changes, ['action', 'measuredOn', 'timezone', 'weight', 'bodyFatPercent']))) invalid('Supply only the requested weigh-in fields.')
      let id: string = revision
      if (correcting) {
        if (typeof input.id !== 'string' || !measurementUuid.test(input.id)) invalid('Identify the exact saved weigh-in before correcting it.')
        id = input.id.toLowerCase()
      }
      const current = correcting ? await readOwnedMeasurement(db, owner, id) : null
      if (correcting && !current) throw new CoachingContextError(404, 'The selected weigh-in was not found.')
      const dateProvided = Object.hasOwn(changes, 'measuredOn')
      const today = dateProvided ? localToday(changes.timezone) : null
      const measuredOn = dateProvided ? (changes.measuredOn === 'today' ? today : changes.measuredOn) : current?.measuredOn
      if ((dateProvided && (!today || typeof measuredOn !== 'string' || measuredOn > today)) ||
        (!dateProvided && Object.hasOwn(changes, 'timezone'))) invalid('Supply a valid local measurement date and named time zone together.')

      let weightKg = current?.weightKg
      let weightUnit = current?.weightUnit ?? null
      let enteredWeight: string | null = null
      if (Object.hasOwn(changes, 'weight')) {
        const item = measuredWeight(changes.weight)
        weightKg = item.kg
        weightUnit = item.unit
        enteredWeight = item.display
      }
      const bodyFatPercent = Object.hasOwn(changes, 'bodyFatPercent') ? changes.bodyFatPercent : current?.bodyFatPercent ?? null
      const values = measurementValues({ measuredOn, weightKg, bodyFatPercent })
      if (!values) invalid('Supply valid measured weight and local date. Body fat can be left unknown.')
      const fields = { ...values, measured_timezone: dateProvided ? changes.timezone as string : current?.timezone ?? null,
        weight_input_unit: weightUnit }
      if (current && current.measuredOn === values.measured_on && current.weightKg === values.weight_kg &&
        current.bodyFatPercent === values.body_fat_percent && current.timezone === fields.measured_timezone &&
        current.weightUnit === fields.weight_input_unit) invalid('The proposal matches the saved weigh-in.')
      const showWeight = (kg: number) => (Math.round(kg / lbInKg * 1000) / 1000) + ' lb'
      const showFat = (percent: number | null) => percent === null ? 'unknown' : percent + '%'
      const showDate = (day: string, zone: string | null) => day + (zone ? ' (' + zone + ')' : '')
      const changeLine = (label: string, before: string | undefined, after: string) =>
        label + ' · ' + (before === undefined ? after : before === after ? after + ' (unchanged)' : before + ' → ' + after)
      const lines = [
        changeLine('Date', current && showDate(current.measuredOn, current.timezone) || undefined, showDate(values.measured_on, fields.measured_timezone)),
        changeLine('Weight', current && showWeight(current.weightKg) || undefined, enteredWeight ?? showWeight(values.weight_kg)),
        changeLine('Body fat', current ? showFat(current.bodyFatPercent) : undefined, showFat(values.body_fat_percent)),
      ]
      return issue({ kind: 'measurement', id, expected: current?.revision ?? null, fields }, owner, revision,
        { title: correcting ? 'Review weigh-in correction' : 'Review new weigh-in', lines })
    } },
    confirm: { async call(input: unknown) {
      const { db, owner } = await authorizeOwner()
      if (!contextObject(input) || !only(input, ['proposal']) || typeof input.proposal !== 'string' ||
        input.proposal.length > 4096 || !/^[\w-]+\.[\w-]{43}$/.test(input.proposal)) invalid('Open a new Nutrition review.')
      const [body, signed] = input.proposal.split('.')
      if (!timingSafeEqual(signature(body), Buffer.from(signed, 'base64url'))) invalid('Open a new Nutrition review.')
      const proposal = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Proposal
      if (proposal.owner !== owner) invalid('Open a new Nutrition review for this account.')

      try {
        if (Date.now() > proposal.expires) {
          // After expiry, recover an exact saved revision without attempting a write.
          if (Date.now() - proposal.expires <= recoverForMs) {
            if (proposal.kind === 'targets') {
              const current = await readTargetsForEdit(db, owner)
              if (current && matchesTargetEdit(current, proposal.revision, proposal.values)) {
                return result({ status: 'saved', targets: current })
              }
            } else {
              const current = await readOwnedMeasurement(db, owner, proposal.id)
              if (current && matchesMeasurementWrite(current, proposal.fields, proposal.revision)) {
                return result({ status: 'saved', entry: current })
              }
              if (current) return result({ status: proposal.expected ? 'conflict' : 'already_exists', entry: current })
            }
          }
          return result({ status: 'expired' })
        }
        if (proposal.kind === 'targets') {
          return result(await saveOwnedTargetEdit(db, owner, proposal.expected, proposal.revision, proposal.values))
        }
        const saved = await saveOwnedMeasurement(db, owner, proposal.id, proposal.fields,
          proposal.expected ? { revision: proposal.expected } : null, proposal.revision)
        if (saved.status === 'created' || saved.status === 'saved') {
          return result({ status: 'saved', entry: saved.entry })
        }
        if (!proposal.expected && saved.status === 'conflict') {
          return result({ status: 'already_exists', entry: saved.entry })
        }
        return result({ status: 'conflict' })
      } catch {
        return result({ status: 'unconfirmed' })
      }
    } },
  }
}
