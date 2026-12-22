import { expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { chatWeekHandler, chatWeekTools } from '@/app/lib/coach/chat-week-tools'
import { COACHING_REFERENCE_VERSION } from '@/app/lib/coach/external-coaching-reference'
import { formatUTCAsLocalDateInZone } from '@/app/lib/timezone-utils'
import { mondayFor, validWeek, weekDate, type ChatWeek } from '@/app/lib/coach/chat-training-week'

const start = '2026-12-28'
const week: ChatWeek = { title: 'Holiday week', rationale: 'Keep it easy.',
  days: Array.from({ length: 7 }, (_, i) => ({ date: weekDate(start,i), kind: 'rest', title: 'Rest',
    work: [], minutes: 0, guidance: 'Take the day off.' })) }

it('uses local calendar dates through a year boundary and both DST changes', () => {
  expect(weekDate(start,6)).toBe('2027-01-03')
  expect(mondayFor('2027-01-03')).toBe(start)
  expect(mondayFor('2027-03-14')).toBe('2027-03-08')
  expect(mondayFor('2027-11-07')).toBe('2027-11-01')
  expect(validWeek(week,start,start)).toBe(true)
})

it('never activates a competing edit or claims success after a lost activation receipt', async () => {
  const requestId = '00000000-0000-4000-8000-000000000001'
  const revision = '00000000-0000-4000-8000-000000000002'
  const basis = { version: 0, contextRevision: 1, basePlanId: null, effectiveFrom: start }
  const input = { startsOn: start, timezone: 'UTC', week, requestId, basis, athleteApproved: true }
  const draft = { status: 'draft', requestId, revision, timezone: 'UTC', effectiveFrom: start,
    localDate: formatUTCAsLocalDateInZone(new Date().toISOString(), 'UTC'),
    basis: { ...basis, version: 1 }, week: { ...week, playbook: COACHING_REFERENCE_VERSION } }
  const saved = { data: { current: true, version: 1 } }
  const rpc = vi.fn().mockResolvedValueOnce(saved)
    .mockResolvedValueOnce({ data: { ...draft, week: { ...draft.week, title: 'Another edit' } } })
  const handler = chatWeekHandler(chatWeekTools.find(t => t.name === 'save_training_week')!,
    async () => ({ owner: 'synthetic' }), () => ({ rpc }) as unknown as SupabaseClient)
  await expect(handler.call(input)).rejects.toMatchObject({ status: 503 })
  expect(rpc.mock.calls.map(([, args]) => args.p_action)).toEqual(['save', 'read'])
  rpc.mockReset().mockResolvedValueOnce(saved).mockResolvedValueOnce({ data: draft })
    .mockResolvedValueOnce({ error: { code: 'timeout' } })
  await expect(handler.call(input)).rejects.toMatchObject({ status: 503 })
  expect(rpc.mock.calls.map(([, args]) => args.p_action)).toEqual(['save', 'read', 'activate'])
  expect(rpc.mock.calls[2][1].p_revision).toBe(revision)
})

it('rejects ambiguous dates, unreviewed fields and hidden work', () => {
  const changed = (fields: Record<string, unknown>) => ({ ...week,
    days: [{ ...week.days[0], ...fields }, ...week.days.slice(1)] })
  for (const bad of [{ date:week.days[1].date }, { kind:'advance' }, { minutes:1 }, { work:['run'] },
    { guidance:' ' }, { title:'line\nbreak' }, { kind:'training',minutes:30 }, { kind:'prior' },
    { kind:'training',minutes:241,work:['ride'] }, { user_id:'other' }]) {
    expect(validWeek(changed(bad),start,start)).toBe(false)
  }
  expect(validWeek({ ...week, days:week.days.slice(1) },start,start)).toBe(false)
  expect(validWeek(week,start,weekDate(start,1))).toBe(false)
  expect(validWeek(changed({ kind:'prior' }),start,weekDate(start,1))).toBe(true)
  expect(validWeek(week,start,weekDate(start,7))).toBe(false)
})
