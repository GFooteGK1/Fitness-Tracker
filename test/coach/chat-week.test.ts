import { expect, it } from 'vitest'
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
