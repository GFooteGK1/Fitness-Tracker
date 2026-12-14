import type { createActivityHistoryTool } from './activity-history-tool'
import { sociusActivityHtml } from './activity-app-ui'
import { CoachingContextError, contextObject } from './coaching-context'
import type { EvidenceQuantity } from './performed-dose-evidence'

export const legacySociusActivityResourceUri = 'ui://socius/activity.html'
export const sociusActivityResource = {
  uri: 'ui://socius/activity-v2.html',
  name: 'SociusFit Activity',
  mimeType: 'text/html;profile=mcp-app',
} as const

export const sociusActivityTool = {
  name: 'show_socius_activity',
  title: 'Show SociusFit activity',
  description: 'Show saved workouts and logged meals for one local date in an Activity card. Use when the athlete wants to see one day of activity. Use get_activity_history for detailed analysis or multiple days. Logged meals are only the meals the athlete recorded.',
  inputSchema: {
    type: 'object',
    required: ['date', 'timezone'],
    properties: {
      date: { type: 'string', format: 'date' },
      timezone: { type: 'string', maxLength: 100, description: 'The athlete’s named IANA time zone. Ask if unknown.' },
    },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  _meta: { ui: { resourceUri: sociusActivityResource.uri, visibility: ['app', 'model'] } },
} as const

export const sociusActivityResourceContents = {
  ...sociusActivityResource,
  text: sociusActivityHtml,
  _meta: {
    ui: { csp: { connectDomains: [], resourceDomains: [] } },
    'openai/ui': { availableDisplayModes: ['inline'] },
  },
}

type ActivityHistoryTool = ReturnType<typeof createActivityHistoryTool>
type WorkoutDomain = Extract<Awaited<ReturnType<ActivityHistoryTool['call']>>['structuredContent']['history']['workouts'],
  { occurrences: unknown[] }>
type WorkoutDetails = WorkoutDomain['occurrences'][number]['details']
type WorkoutRecord = WorkoutDetails['records'][number]
type SegmentedEvent = Extract<WorkoutRecord, { recordKind: 'segmented_logged_event' }>

function quantityText(quantity: EvidenceQuantity, label: string) {
  if (quantity.kind === 'unknown') return []
  return [`${quantity.kind === 'exact' ? quantity.value : `${quantity.min}–${quantity.max}`} ${label}`]
}

function setDetail(set: unknown) {
  if (!contextObject(set)) return null
  const reps = Number.isSafeInteger(set.reps_per_leg) && Number(set.reps_per_leg) >= 0 ? `${set.reps_per_leg} reps per leg`
    : Number.isSafeInteger(set.reps) && Number(set.reps) >= 0 ? `${set.reps} reps` : null
  const load = contextObject(set.load) && typeof set.load.value === 'number' && Number.isFinite(set.load.value)
    && set.load.value >= 0 && (set.load.unit === 'lb' || set.load.unit === 'kg') ? `${set.load.value} ${set.load.unit}`
    : typeof set.weight === 'string' ? set.weight.trim().slice(0, 32) : null
  const dose = [reps, load].filter(Boolean).join(' at ')
  const details = [dose, positiveNumber(set.rpe) && set.rpe <= 10 ? `RPE ${set.rpe}` : null,
    typeof set.rir === 'number' && Number.isFinite(set.rir) && set.rir >= 0 ? `RIR ${set.rir}` : null].filter(Boolean).join(' · ')
  const count = positiveNumber(set.sets) && Number.isSafeInteger(set.sets) ? set.sets : null
  const hasId = typeof set.id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(set.id)
  return details || count || hasId ? { count: count ?? 1, details } : null
}

function statusFor(domain: { status: string; retrievalComplete: boolean }) {
  if (domain.status === 'unavailable') return 'unavailable'
  if (domain.status === 'partial' || !domain.retrievalComplete) return 'partial'
  return domain.status === 'no_records' ? 'no_records' : 'available'
}

function positiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function distanceText(distance: unknown) {
  return contextObject(distance) && positiveNumber(distance.value)
    && typeof distance.unit === 'string' && ['m', 'km', 'mi', 'ft', 'yd'].includes(distance.unit)
    ? `${distance.value} ${distance.unit}` : null
}

type SavedSet = NonNullable<ReturnType<typeof setDetail>>
function recordedSets(record: WorkoutRecord, details: WorkoutDetails): SavedSet[] {
  const sources = 'recordedEvent' in record
    ? [record.recordedEvent.performed.sets, record.recordedEvent.performed.set_details]
    : details.nestedSetContexts.filter(set => set.sourcePath === record.sourcePath + '.sets'
      || set.sourcePath === record.sourcePath + '.set_details').map(set => set.recordedSets)
  let countOnly: SavedSet[] = []
  for (const source of sources) {
    if (!Array.isArray(source)) continue
    const entries = source.flatMap(set => setDetail(set) ?? [])
    if (entries.some(entry => entry.details)) return entries
    if (!countOnly.length) countOnly = entries
  }
  return countOnly
}

function setLines(sets: SavedSet[], limit = sets.length) {
  let last = 0
  const lines = sets.slice(0, limit).map(set => {
    const first = last + 1
    last += set.count
    const label = Number.isSafeInteger(last)
      ? set.count === 1 ? `Set ${first}` : `Sets ${first}–${last}`
      : set.count === 1 ? 'Saved set' : `${set.count} saved sets`
    return set.details ? label + ' · ' + set.details : label
  })
  if (sets.length > limit) lines.push(`+${sets.length - limit} more saved set entries`)
  return lines
}

function estimatedMovement(record: WorkoutRecord) {
  if (record.basis === 'estimated_work') return true
  if (!('recordedEvent' in record)) return false
  const source = record.recordedFieldProvenance
  return record.nameProvenance.origin === 'model_estimated' || source.default.origin === 'model_estimated'
    || Object.entries(source.overrides).some(([path, provenance]) =>
      path.startsWith(record.sourcePath + '.performed.') && provenance.origin === 'model_estimated')
}

function movementLine(record: WorkoutRecord, sets: SavedSet[] = [], includeRounds = true) {
  const { quantities } = record
  const loadUnit = 'loadUnit' in record ? record.loadUnit : 'loadUnit' in quantities ? quantities.loadUnit : null
  const performed = 'recordedEvent' in record ? record.recordedEvent.performed : null
  const evidence = 'setEvidence' in record && contextObject(record.setEvidence) ? record.setEvidence : null
  const distance = performed ? distanceText(performed.distance) : positiveNumber(evidence?.distanceMetres) ? `${evidence.distanceMetres} m` : null
  const seconds = performed ? performed.time_s : evidence?.durationSeconds
  const setCount = sets.reduce((sum, set) => sum + set.count, 0)
  const rounds = 'segmentContext' in record ? record.segmentContext.recordedRounds : null
  const roundsEstimated = 'segmentContext' in record && record.segmentContext.roundsProvenance.origin === 'model_estimated'
  const subreps = performed?.subreps
  const load = loadUnit === 'lb' || loadUnit === 'kg' ? quantityText(quantities.load, loadUnit) : []
  if (!load.length && typeof record.recordedWeight?.value === 'string') {
    const weight = record.recordedWeight.value.trim().slice(0, 32)
    if (weight) load.push(weight)
  }
  const metrics = [
    ...quantityText(quantities.sets, 'sets'),
    ...(quantities.sets.kind === 'unknown' && Number.isSafeInteger(setCount) && setCount > 0 ? [`${setCount} saved ${setCount === 1 ? 'set' : 'sets'}`] : []),
    ...quantityText(quantities.repetitions, 'reps recorded'),
    ...(contextObject(subreps) && positiveNumber(subreps.value) && typeof subreps.unit === 'string' && subreps.unit.trim()
      ? [`${subreps.value} subreps (${subreps.unit.trim().slice(0, 32)})`] : []),
    ...load,
    ...quantityText(quantities.durationMinutes, 'min'),
    ...(distance ? [distance] : []),
    ...(positiveNumber(seconds) && quantities.durationMinutes.kind === 'unknown' ? [`${seconds} s`] : []),
    ...(includeRounds && positiveNumber(rounds) && Number.isSafeInteger(rounds) && rounds > 1
      ? [`${rounds} recorded rounds${roundsEstimated ? ' (estimated)' : ''}`] : []),
    ...(estimatedMovement(record) ? ['estimated'] : []),
    ...(record.completionState === 'uncertain' ? ['completion uncertain'] : []),
  ]
  const name = record.recordedName?.trim().slice(0, 100) || 'Recorded movement'
  return metrics.length ? `${name} · ${metrics.join(' · ')}` : name
}

function movementSummary(event: SegmentedEvent) {
  const { distance, sets, set_details, subreps, time_s } = event.recordedEvent.performed
  if (sets != null || set_details != null || subreps != null) return null
  const name = event.recordedName.trim().slice(0, 100)
  const repetitions = event.quantities.repetitions
  const reps = repetitions.kind === 'exact' && repetitions.value > 0 ? repetitions.value : null
  const span = distanceText(distance)
  const time = positiveNumber(time_s) ? `${time_s} s` : null
  if (!name || !(span || reps || time) || repetitions.kind === 'bounded'
    || (distance != null && !span) || (time_s != null && !time)) return null
  const loadAmount = event.quantities.load
  const load = event.loadUnit && !(loadAmount.kind === 'exact' && loadAmount.value === 0)
    ? quantityText(loadAmount, event.loadUnit)[0] : undefined
  const extras = [reps && span ? span : null, time].filter(Boolean)
  const machine = /\b(?:bike\s*erg|row\s*erg|ski\s*erg|bike|rower|ergometer|treadmill)\b/i.test(name)
  const movement = reps ? `${reps} ${name}` : span ? `${span}${machine ? ' on the ' : ' '}${name}` : name
  return movement + (load ? ` at ${load}` : '') + (extras.length ? ` · ${extras.join(' · ')}` : '') + (estimatedMovement(event) ? ' (estimated)' : '')
}

function clockScore(value: string | null) {
  const time = value?.trim()
  return time && /^\d{1,4}:[0-5]\d(?::[0-5]\d)?$/.test(time) && /[1-9]/.test(time) ? time : undefined
}

function summarizeCircuit(
  block: WorkoutDetails['blockContexts'][number] | undefined,
  records: WorkoutRecord[],
  singleBlock?: WorkoutDetails['singleBlock'],
) {
  if (block?.recorded.block_type !== 'FOR_TIME') return undefined
  const events = records.filter((record): record is SegmentedEvent =>
    'recordedEvent' in record && record.blockContextPath === block.sourcePath)
  const segment = events[0]?.segmentContext
  const rounds = segment?.recordedRounds
  if (typeof rounds !== 'number' || !Number.isSafeInteger(rounds) || rounds < 1
    || events.length !== records.length || !events.every(event => event.segmentContext.sourcePath === segment?.sourcePath)) {
    return undefined
  }
  const movements = events.map(movementSummary)
  if (!movements.every(movement => movement !== null)) return undefined

  const blockScore = block.recorded.block_score
  const seconds = contextObject(blockScore) ? blockScore.time_s : null
  const hasBlockTime = positiveNumber(seconds) && Number.isSafeInteger(seconds)
  const finishTime = hasBlockTime
    ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
    : clockScore(singleBlock?.primaryScore ?? null)
  const finishSource = hasBlockTime
    ? block.fieldProvenance.overrides[block.sourcePath + '.block_score.time_s'] ?? block.fieldProvenance.default
    : singleBlock?.scoreSource
  const roundsEstimated = segment?.roundsProvenance.origin === 'model_estimated'
  return {
    format: `${rounds} ${rounds === 1 ? 'round' : 'rounds'} for time${roundsEstimated ? ' (estimated)' : ''}`,
    movements,
    ...(finishTime && { finishTime: finishSource?.origin === 'model_estimated' ? finishTime + ' (estimated)' : finishTime }),
  }
}

type WorkoutSection = { label: string; details: string[]; workoutSummary?: ReturnType<typeof summarizeCircuit> }

function workoutSession(details: WorkoutDetails, performed: WorkoutRecord[], sets: Map<WorkoutRecord, SavedSet[]>) {
  const blocks = details.sessionBlocks ?? []
  if (!performed.length) return undefined
  const involved = blocks.length > 1 || blocks.some(block => block.segmentSizes.length > 1)
    || performed.length > 5 || [...sets.values()].some(value => value.length > 6)
  if (!involved) return undefined

  const groups = new Map<string, WorkoutRecord[]>()
  for (const record of performed) {
    const path = /^(?:blocks(?:\.blocks)?\[\d+\])/.exec(record.sourcePath)?.[0] ?? ''
    const records = groups.get(path) ?? []
    records.push(record)
    groups.set(path, records)
  }
  const fullRows = (records: WorkoutRecord[], includeRounds = true) => records.flatMap(record =>
    [movementLine(record, [], includeRounds), ...setLines(sets.get(record) ?? [])])
  const blockContexts = new Map(details.blockContexts.map(block => [block.sourcePath, block]))
  const sections: WorkoutSection[] = []
  const summaries = new Map<string, ReturnType<typeof summarizeCircuit>>()
  for (const block of blocks) {
    const records = groups.get(block.path) ?? []
    if (!records.length) continue
    if (block.segmentSizes.length <= 1) {
      const circuit = block.segmentSizes[0] === records.length
        ? summarizeCircuit(blockContexts.get(block.path), records, details.singleBlock) : undefined
      summaries.set(block.path, circuit)
      sections.push({ label: block.label, details: fullRows(records), ...(circuit && { workoutSummary: circuit }) })
      continue
    }
    for (const [index] of block.segmentSizes.entries()) {
      const segment = records.filter(record => 'segmentContext' in record
        && record.segmentContext.sourcePath === `${block.path}.segments[${index}]`)
      if (!segment.length) continue
      const context = 'segmentContext' in segment[0] ? segment[0].segmentContext : null
      const rounds = context?.recordedRounds
      const estimated = context?.roundsProvenance.origin === 'model_estimated' ? ' (estimated)' : ''
      const suffix = positiveNumber(rounds) && Number.isSafeInteger(rounds) ? ` · ${rounds} ${rounds === 1 ? 'round' : 'rounds'}${estimated}` : ''
      sections.push({ label: `${block.label} · Segment ${index + 1}${suffix}`, details: fullRows(segment, false) })
    }
  }
  const knownPaths = new Set(blocks.map(block => block.path))
  const ungrouped = [...groups].flatMap(([path, group]) => knownPaths.has(path) ? [] : group)
  if (ungrouped.length) sections.push({ label: 'Recorded work', details: fullRows(ungrouped) })
  if (!sections.length) return undefined

  const explicit = blocks.filter(block => block.phase === 'Main work')
  const candidates = blocks.filter(block => !block.phase || block.phase === 'Conditioning')
  const focused = explicit.length ? explicit : candidates.length === 1 && !ungrouped.length ? candidates : []
  const focusRecords = focused.flatMap(block => groups.get(block.path) ?? [])
  const focusSummary = focused.length === 1 ? summaries.get(focused[0].path) : undefined
  const focus: WorkoutSection = focusRecords.length ? {
    label: focused.length === 1 ? focused[0].label : 'Main work',
    details: [...new Set(focusRecords.map(record => movementLine(record, sets.get(record))))].slice(0, 3),
    ...(focusSummary && focusSummary.movements.length <= 5 && { workoutSummary: focusSummary }),
  } : {
    label: 'Session overview',
    details: [...new Set(sections.map(section => section.label))].slice(0, 3),
  }
  const missedBlock = blocks.some(block => !groups.has(block.path))
  return { focus, sections, detailsIncomplete: details.status !== 'available' || missedBlock }
}

export function createSociusActivityTool(historyTool: ActivityHistoryTool) {
  return {
    async call(input: unknown) {
      if (!contextObject(input) || Object.keys(input).some(key => key !== 'date' && key !== 'timezone')
        || typeof input.date !== 'string' || typeof input.timezone !== 'string') {
        throw new CoachingContextError(400, 'Supply a local date and a named IANA timezone')
      }
      const result = await historyTool.call({
        startDate: input.date, endDate: input.date, timezone: input.timezone, domains: ['workouts', 'meals'],
      }, { includeWorkoutSummary: true })
      const { window, workouts, meals } = result.structuredContent.history
      if (!('occurrences' in workouts) || !('occurrences' in meals)) {
        throw new CoachingContextError(503, 'Activity is unavailable')
      }

      const activity = {
        date: window.startDate,
        timezone: window.timezone,
        workouts: {
          status: statusFor(workouts),
          entries: workouts.occurrences.map(({ details, revision }) => {
            const performed = details.records.filter(record => record.completionState !== 'explicitly_not_completed')
            const sets = new Map(performed.map(record => [record, recordedSets(record, details)]))
            const session = workoutSession(details, performed, sets)
            const workoutSummary = details.singleBlock
              ? summarizeCircuit(details.blockContexts[0], performed, details.singleBlock) : undefined
            const rows = performed.slice(0, 5).flatMap(record => [
              movementLine(record), ...setLines(sets.get(record) ?? [], 6),
            ])
            if (performed.length > 5) rows.push(`+${performed.length - 5} more saved movement entries`)
            if (details.status !== 'available' || !rows.length) rows.push('Some workout details are unavailable.')
            return { label: 'Saved workout', revision, details: rows, ...(workoutSummary && { workoutSummary }), ...(session && { session }) }
          }),
        },
        meals: {
          status: statusFor(meals),
          entries: meals.occurrences.map(({ mealTiming, items, macros, revision, source }) => {
            const label = typeof mealTiming === 'string' && mealTiming
              ? mealTiming.toLowerCase().replaceAll('_', ' ').replace(/^./, char => char.toUpperCase()).slice(0, 40)
              : 'Logged meal'
            const details = items.flatMap(item => item?.food ? [[item.food, item.portion].filter(Boolean).join(' · ')] : [])
            if (macros.calories !== null) {
              const basis = source.macros?.origin === 'model_estimated' ? 'estimated' : 'recorded'
              details.push(`${macros.calories} kcal ${basis}`)
            }
            return { label, revision, details }
          }),
        },
      }
      return {
        content: [{ type: 'text' as const, text: `SociusFit Activity for ${activity.date}. Use get_activity_history for the underlying records or a text answer.` }],
        _meta: { activity },
      }
    },
  }
}
