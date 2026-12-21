import type { SupabaseClient } from '@supabase/supabase-js'
import { valid } from './activity-input-schema'
import { dailyMappingSchema } from './activity-record-contract'
import { stableStringify } from './rolling-weekly-contracts'
import type { DraftWork, ShownSessionDraft } from './session-draft-tools'

type Amounts = { sets?: number; reps?: number; load?: { value: number; unit: 'lb' | 'kg' }; durationSeconds?: number; restSeconds?: number }

function seconds(text: string) {
  const match = /^(\d+(?:\.\d+)?)\s*(s|sec(?:ond)?s?|min(?:ute)?s?)$/i.exec(text.trim())
  return match ? Number(match[1]) * (/^m/i.test(match[2]) ? 60 : 1) : undefined
}

// Only the prescription the athlete saw is authoritative. Keep variable work
// verbatim rather than inferring a fixed dose from a range, ladder or interval.
export function fixedAmounts(work: DraftWork): Amounts {
  const dose = work.dose.trim()
  const strength = /^(\d+)\s*(?:x|×|sets?\s+of)\s*(\d+)(?:\s+reps?)?(?:\s*(?:at|@)\s*(\d+(?:\.\d+)?)\s*(lb|kg|#)s?)?$/i.exec(dose)
  const reps = /^(\d+)\s+reps?$/i.exec(dose)
  return {
    ...(strength ? { sets: Number(strength[1]), reps: Number(strength[2]) } : reps ? { reps: Number(reps[1]) } : {}),
    ...(strength?.[3] ? { load: { value: Number(strength[3]), unit: strength[4].toLowerCase() === 'kg' ? 'kg' : 'lb' } } : {}),
    durationSeconds: seconds(dose), restSeconds: seconds(work.rest),
  }
}

type Actual = {
  movement_name: string
  performed: Pick<Amounts, 'sets' | 'reps' | 'load'> & {
    time_s?: number
    set_details?: Pick<Amounts, 'reps' | 'load'>[]
  }
}
type Completion = {
  workoutId: string
  needsReview: boolean
  mapping: { revision: string; events: { plannedIndex: number | null; restSeconds?: number }[]; skipped: number[] }
  blocks: { segments: { events: Actual[] }[] }[]
}
type Snapshot = {
  owner: string
  date: string
  revision: string
  shownAt: string | null
  existingAtUpgrade: boolean
  feedback: string | null
  acceptedAt: string | null
  prescription: ShownSessionDraft
  completion: Completion | null
}
const phases = ['warmUp', 'mainWork', 'supportingWork', 'cooldown'] as const
const fields = ['sets', 'reps', 'load', 'durationSeconds', 'restSeconds'] as const
const same = (a: unknown, b: unknown) => stableStringify(a ?? null) === stableStringify(b ?? null)

function exercises(plan: ShownSessionDraft) {
  return phases.flatMap(phase => plan[phase].map((work, index) => ({ phase, index, ...work, quantities: fixedAmounts(work) })))
}

// Match retained exercises before pairing replacements. Inserting one warm-up
// must not turn every subsequent exercise into a substitution.
function edits(previous: ShownSessionDraft, current: ShownSessionDraft) {
  const before = exercises(previous)
  const after = exercises(current)
  const remaining = new Set(after)
  const matched = before.map(row => {
    const retained = after.find(next => remaining.has(next) && next.phase === row.phase && next.activity === row.activity)
    if (retained) remaining.delete(retained)
    return retained
  })
  const changes = []
  for (const [i, row] of before.entries()) {
    const next = matched[i] ?? after.find(candidate => remaining.has(candidate) && candidate.phase === row.phase)
    if (next) remaining.delete(next)
    if (!same(row, next)) changes.push({ kind: !next ? 'removed' : row.activity !== next.activity ? 'substitution' : 'modified',
      before: row, after: next ?? null })
  }
  for (const next of remaining) changes.push({ kind: 'added', before: null, after: next })
  return changes
}

function compare(plan: ShownSessionDraft, link: Completion) {
  const { mapping, workoutId } = link
  if (link.needsReview || !valid(mapping, dailyMappingSchema)) return { workoutId, status: 'needs_review' }
  const planned = exercises(plan)
  const actuals = link.blocks.flatMap(block => block.segments.flatMap(segment => segment.events))
  if (actuals.length !== mapping.events.length) return { workoutId, status: 'needs_review' }
  const reported = new Set<number>()
  const work = actuals.map((event, i) => {
    const { plannedIndex, restSeconds } = mapping.events[i]
    const { performed, movement_name: activity } = event
    const actual = { activity, performed, restSeconds }
    if (plannedIndex === null) return { status: 'extra', actual }
    const prescription = planned[plannedIndex]
    reported.add(plannedIndex)
    const details = performed.set_details
    const values = { sets: performed.sets ?? details?.length, reps: performed.reps, load: performed.load,
      durationSeconds: performed.time_s, restSeconds }
    const changes = []
    const unknown = []
    const amountsPlanned = prescription.quantities
    if (amountsPlanned.durationSeconds == null && amountsPlanned.reps == null) unknown.push('dose')
    if (amountsPlanned.restSeconds == null && !/^none$/i.test(prescription.rest)) unknown.push('rest')
    if (activity !== prescription.activity) changes.push({ field: 'activity', before: prescription.activity, after: activity })
    for (const field of fields) {
      const target = prescription.quantities?.[field]
      if (target == null) continue
      const amounts = details?.length && (field === 'reps' || field === 'load')
        ? details.map(set => set[field]) : [values[field]]
      if (amounts.some(amount => amount == null)) unknown.push(field)
      if (amounts.some(amount => amount != null && !same(amount, target))) {
        changes.push({ field, before: target, after: amounts.length === 1 ? amounts[0] : amounts })
      }
    }
    return { plannedIndex, planned: prescription, actual, changes, unknown,
      status: changes.length ? 'modified' : 'reported' }
  })
  const omitted = planned.flatMap((row, plannedIndex) => reported.has(plannedIndex) ? [] : [{
    plannedIndex, planned: row, status: mapping.skipped.includes(plannedIndex) ? 'skipped' : 'unreported',
  }])
  return { workoutId, status: 'linked', work: [...work, ...omitted] }
}

function summarizeDay(versions: Snapshot[]) {
  const first = versions[0]
  const last = versions[versions.length - 1]
  const accepted = last.acceptedAt !== null
  // Changes in history coverage alone are not changes to the displayed work.
  const prescription = ({ dayType, title, objective, warmUp, mainWork, supportingWork, cooldown, scaleWhen, stopWhen }: ShownSessionDraft) =>
    ({ dayType, title, objective, warmUp, mainWork, supportingWork, cooldown, scaleWhen, stopWhen })
  const changed = !same(prescription(first.prescription), prescription(last.prescription))
  return {
    date: first.date, firstRevision: first.revision, acceptedRevision: accepted ? last.revision : null,
    decision: !accepted ? 'no_decision' : changed ? 'accepted_with_changes' : 'accepted_as_written',
    dayType: last.prescription.dayType,
    versions: versions.map((entry, i) => ({
      revision: entry.revision, shownAt: entry.shownAt, existingAtUpgrade: entry.existingAtUpgrade, feedback: entry.feedback, acceptedAt: entry.acceptedAt,
      ...(i ? { changes: edits(versions[i - 1].prescription, entry.prescription) } : {}),
    })),
    execution: last.completion ? compare(last.prescription, last.completion) : null,
  }
}

function rate(count: number, denominator: number) {
  return { count, denominator, rate: denominator ? count / denominator : null }
}

export async function readDailyProgramming(db: SupabaseClient, owner: string, start: string, end: string, cutoff: string) {
  const unavailable = { status: 'unavailable', decisions: null, linkedCompletion: null, days: null }
  try {
    const { data, error } = await db.rpc('read_daily_programming', { p_start: start, p_end: end, p_cutoff: cutoff })
    if (error || !Array.isArray(data)) return unavailable
    const grouped = new Map<string, Snapshot[]>()
    for (const row of data as Snapshot[]) {
      if (row.owner !== owner || row.date < start || row.date > end || row.date !== row.prescription.date
        || (row.completion && (!row.acceptedAt || row.completion.mapping.revision !== row.revision))) return unavailable
      const versions = grouped.get(row.date) ?? []
      if (versions.at(-1)?.acceptedAt || versions.some(v => v.revision === row.revision)) return unavailable
      versions.push(row)
      grouped.set(row.date, versions)
    }
    const days = Array.from(grouped.values(), summarizeDay)
    const decisions = (kind: string) => rate(days.filter(day => day.decision === kind).length, days.length)
    const eligible = days.filter(day => day.acceptedRevision && day.dayType !== 'rest')
    return {
      status: days.some(day => day.execution?.status === 'needs_review') ? 'partial' : 'available',
      presentedDays: days.length,
      decisions: { acceptedAsWritten: decisions('accepted_as_written'), acceptedWithChanges: decisions('accepted_with_changes'),
        noDecision: decisions('no_decision') },
      linkedCompletion: rate(eligible.filter(day => day.execution !== null).length, eligible.length),
      days,
    }
  } catch {
    return unavailable
  }
}
