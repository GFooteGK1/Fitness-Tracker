import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fixedAmounts, readDailyProgramming } from '@/app/lib/coach/daily-programming-review'

const date = '2026-12-21'
const work = { activity: 'Bench', dose: '3 × 5 @ 80 kg', rest: '1.5 min', effort: 'Moderate' }
const row = { owner: 'one', revision: 'r1', date, shownAt: '2026-12-21T08:00:00Z', acceptedAt: '2026-12-21T08:01:00Z',
  prescription: { date, dayType: 'rest', warmUp: [], mainWork: [], supportingWork: [], cooldown: [] } }
function review(data: unknown[]) {
  const db = { rpc: async () => ({ data, error: null }) } as unknown as SupabaseClient
  return readDailyProgramming(db, 'one', '2026-12-01', date, '2026-12-21T12:00:00Z')
}

describe('daily evidence limits', () => {
  it('uses displayed fixed amounts only, keeping ranges, intervals and distances unknown', () => {
    expect(fixedAmounts(work)).toMatchObject({ sets: 3, reps: 5, load: { value: 80, unit: 'kg' }, restSeconds: 90 })
    for (const dose of ['3 x 4–6', '5 x 100 m', '5 m', '1-2 min', '5 @ 80%']) {
      const amounts = fixedAmounts({ ...work, dose })
      expect(amounts.reps).toBeUndefined()
      expect(amounts.durationSeconds).toBeUndefined()
    }
  })

  it('keeps full rest in decisions only and reports null rates without eligible days', async () => {
    expect(await review([row])).toMatchObject({ decisions: { acceptedAsWritten: { rate: 1 } },
      linkedCompletion: { denominator: 0, rate: null } })
    expect(await review([])).toMatchObject({ decisions: { noDecision: { denominator: 0, rate: null } } })
  })

  it('refuses foreign or repeated versions and conflicting decisions', async () => {
    for (const rows of [[{ ...row, owner: 'other' }], [row, row], [row, { ...row, revision: 'r2' }]]) {
      expect(await review(rows)).toMatchObject({ status: 'unavailable', decisions: null })
    }
  })
})
