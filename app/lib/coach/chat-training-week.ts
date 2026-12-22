import { formatUTCAsLocalDateWithOffset, localDateToUTCStart } from '../timezone-utils'
import { contextObject, type ContextRow } from './coaching-context'

const text = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength })
export const objectSchema = <T extends Record<string, object>>(properties: T) => ({
  type: 'object' as const, properties, required: Object.keys(properties), additionalProperties: false,
})
export const weekSchema = objectSchema({
  title: text(100), rationale: text(600),
  days: { type: 'array', minItems: 7, maxItems: 7, items: objectSchema({
    date: text(10), kind: { enum: ['training', 'recovery', 'rest', 'prior'], type: 'string' },
    title: text(100), minutes: { type: 'integer', minimum: 0, maximum: 240 },
    work: { type: 'array', maxItems: 7, items: text(180) }, guidance: text(180),
  }) },
})

export interface ChatWeek {
  title: string
  rationale: string
  days: Array<{ date: string; kind: 'training' | 'recovery' | 'rest' | 'prior'
    title: string; minutes: number; work: string[]; guidance: string }>
}

export function exactFields(value: unknown, fields: Record<string, unknown>): value is ContextRow {
  return contextObject(value) && Object.keys(value).length === Object.keys(fields).length
    && Object.keys(fields).every(key => Object.hasOwn(value, key))
}

export function weekDate(monday: string, offset: number) {
  const start = Date.parse(localDateToUTCStart(monday, 0))
  return formatUTCAsLocalDateWithOffset(new Date(start + offset * 86_400_000).toISOString(), 0)
}

export function mondayFor(date: string) {
  return weekDate(date, -((new Date(localDateToUTCStart(date, 0)).getUTCDay() + 6) % 7))
}

const clean = (value: unknown, max: number) => typeof value === 'string' && value.length <= max
  && value.trim().length > 0 && !/[\p{Cc}\p{Cf}]/u.test(value)
export const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)

export function validWeek(value: unknown, start: string, effective: unknown): value is ChatWeek {
  const { days } = weekSchema.properties
  return typeof effective === 'string' && Array.from({ length: 7 }, (_, i) => weekDate(start, i)).includes(effective)
    && exactFields(value, weekSchema.properties) && clean(value.title, 100) && clean(value.rationale, 600)
    && Array.isArray(value.days) && value.days.length === 7 && value.days.every((day, i) => {
      if (!exactFields(day, days.items.properties) || day.date !== weekDate(start, i)
        || !clean(day.title, 100) || !clean(day.guidance, 180) || !Array.isArray(day.work)
        || typeof day.minutes !== 'number' || !Number.isInteger(day.minutes)) return false
      if (weekDate(start, i) < effective || day.kind === 'rest') {
        return day.kind === (weekDate(start, i) < effective ? 'prior' : 'rest') && day.minutes === 0 && !day.work.length
      }
      return (day.kind === 'training' || day.kind === 'recovery') && day.minutes > 0 && day.minutes <= 240
        && day.work.length > 0 && day.work.length <= 7 && day.work.every(line => clean(line, 180))
    })
}

// Only produce schedule identities, never supervised execution IDs or completion links.
export function projectChatWeek(row: ContextRow, start: string) {
  const { revision, basis } = row
  if (!contextObject(row.week) || typeof row.week.playbook !== 'string') return null
  const { playbook, ...week } = row.week
  if (row.starts_on !== start || !validId(revision) || !contextObject(basis)
    || (basis.basePlanId !== null && !validId(basis.basePlanId))
    || !validWeek(week, start, basis.effectiveFrom) || typeof row.activated_at !== 'string'
    || !Number.isFinite(Date.parse(row.activated_at))) return null
  const end = weekDate(start, 6)
  const sessions: ContextRow[] = week.days.flatMap(day =>
    day.kind === 'rest' || day.kind === 'prior' ? [] : [{
      id: revision + '/' + day.date, scheduled_date: day.date, status: 'planned', completed_workout_id: null,
      prescription: { format: 'chat_week_v1', title: day.title, intent: day.guidance, scheduledMinutes: day.minutes,
        kind: day.kind, work: day.work },
    }])
  return {
    program: { title: week.title, start_date: start, end_date: end },
    plan: { id: revision, version: row.version, plan_mode: 'chat_week', status: 'accepted', window_start: start,
      window_end: end, accepted_at: row.activated_at, reference_version: playbook,
      intent: { format: 'chat_week_v1', rationale: week.rationale } },
    sessions, scheduleWindow: { startsOn: start, endsOn: end, effectiveFrom: String(basis.effectiveFrom),
      restDays: week.days.filter(day => day.kind === 'rest').map(({ date, title, guidance }) => ({ date, title, guidance })) },
    savedRationale: null, rationaleSourceStatus: 'missing' as const,
  }
}
