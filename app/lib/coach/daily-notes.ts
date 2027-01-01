import type { SupabaseClient } from '@supabase/supabase-js'
import { calendarAnchor, localToday, measurementUuid } from '../body-composition/measurements'
import { CoachingContextError, contextObject } from './coaching-context'

const table = 'coach_daily_notes'
const columns = 'user_id,request_id,local_date,timezone,note,created_at'
const maxNotes = 10
type Owner = { db: SupabaseClient; owner: string }

export const saveDailyNoteTool = {
  name: 'save_socius_daily_note',
  title: 'Save how I feel',
  description: 'Log a clear first-person wellness report in the athlete’s own words. Use an exact local date, named time zone and a stable UUID per report. Never save hypotheticals, questions, other people’s data or inferred ratings. Retry only with identical arguments. Offer the optional five ratings in chat after a verified save.',
  inputSchema: {
    type: 'object',
    properties: {
      requestId: { type: 'string', format: 'uuid' },
      date: { type: 'string', format: 'date' },
      timezone: { type: 'string', maxLength: 100 },
      note: { type: 'string', minLength: 1, maxLength: 1000 },
    },
    required: ['requestId', 'date', 'timezone', 'note'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  _meta: { ui: { visibility: ['model'] } },
}

function receipt(status: 'saved' | 'unconfirmed' | 'conflict', date: string) {
  const text = status === 'saved' ? 'Note saved for ' + date + '.'
    : status === 'conflict' ? 'This request already belongs to a different report. Nothing was replaced.'
      : 'Save unconfirmed. Retry only with the original request ID and identical arguments.'
  return { content: [{ type: 'text' as const, text }], structuredContent: { status, date } }
}

function validNote(note: unknown): note is string {
  return typeof note === 'string' && !!note.trim() && !note.includes('\0') && Array.from(note).length <= 1000
}

export function createDailyNotes(authorizeOwner: () => Promise<Owner>) {
  return {
    async call(input: unknown) {
      const { db, owner } = await authorizeOwner()
      if (!contextObject(input) || Object.keys(input).length !== 4 ||
        typeof input.requestId !== 'string' || !measurementUuid.test(input.requestId) ||
        typeof input.date !== 'string' || calendarAnchor(input.date) === null || !validNote(input.note)) {
        throw new CoachingContextError(400, 'Supply a request UUID, local date, time zone and note of up to 1000 characters.')
      }
      const today = localToday(input.timezone)
      if (!today || input.date > today) throw new CoachingContextError(400, 'Check the local date and time zone.')
      const id = input.requestId.toLowerCase()
      const { date, timezone, note } = input
      try {
        const write = await db.from(table).insert({ request_id: id, local_date: date, timezone, note })
        if (write.error && write.error.code !== '23505') return receipt('unconfirmed', date)
        const { data, error } = await db.from(table).select(columns).eq('user_id', owner).eq('request_id', id).maybeSingle()
        if (error || !data || data.user_id !== owner || data.request_id !== id) return receipt('unconfirmed', date)
        if (data.local_date !== date || data.timezone !== timezone || data.note !== note) {
          return receipt(write.error ? 'conflict' : 'unconfirmed', date)
        }
        return receipt('saved', date)
      } catch {
        return receipt('unconfirmed', date)
      }
    },
    async read(date: string) {
      const { db, owner } = await authorizeOwner()
      const { data, error } = await db.from(table).select(columns).eq('user_id', owner).eq('local_date', date)
        .order('created_at', { ascending: false }).limit(maxNotes + 1)
      if (error || !Array.isArray(data) || data.some(row => row.user_id !== owner || row.local_date !== date || !validNote(row.note))) {
        throw new CoachingContextError(503, 'Daily notes unavailable')
      }
      return { notes: data.slice(0, maxNotes).map(row => row.note as string), more: data.length > maxNotes }
    },
  }
}
