import type { SupabaseClient } from '@supabase/supabase-js'
import { contextObject } from './coaching-context'
import { stableStringify } from './rolling-weekly-contracts'

const table = 'coach_daily_checkins'
const columns = 'user_id,local_date,check_in_revision,session_draft'
const draftRevisionColumn = 'session_draft->>revision'

export type DailySessionDraftRead =
  | { status: 'saved'; revision: string; draft: unknown }
  | { status: 'missing' }
  | { status: 'unavailable' }

export async function readDailySessionDraft(db: SupabaseClient, owner: string, date: string, revision?: string): Promise<DailySessionDraftRead> {
  try {
    const byDate = db.from(table).select(columns)
      .eq('user_id', owner).eq('local_date', date)
    const { data, error } = await (revision === undefined ? byDate : byDate.eq('check_in_revision', revision)).limit(2)
    if (error || !Array.isArray(data) || data.length > 1) return { status: 'unavailable' }
    if (!data.length) return { status: 'missing' }
    const row = data[0]
    if (!contextObject(row) || row.user_id !== owner || row.local_date !== date) return { status: 'unavailable' }
    if (row.session_draft == null) return { status: 'missing' }
    if (!contextObject(row.session_draft) || row.session_draft.date !== date || typeof row.check_in_revision !== 'string'
      || !row.check_in_revision || (revision !== undefined && row.check_in_revision !== revision)) return { status: 'unavailable' }
    return { status: 'saved', revision: row.check_in_revision, draft: row.session_draft }
  } catch {
    return { status: 'unavailable' }
  }
}

export type DailyDecision = 'accepted' | 'pending' | 'unavailable'

export async function readDailyDecision(db: SupabaseClient, owner: string, date: string, revision: string): Promise<DailyDecision> {
  try {
    const { data, error } = await db.from('daily_acceptances').select('user_id,local_date,revision')
      .eq('user_id', owner).eq('local_date', date).limit(2)
    if (error || !Array.isArray(data) || data.length > 1) return 'unavailable'
    if (!data.length) return 'pending'
    return data[0].user_id === owner && data[0].local_date === date && data[0].revision === revision ? 'accepted' : 'unavailable'
  } catch {
    return 'unavailable'
  }
}

/** Update only the check-in and draft revisions used when validating this draft. */
export async function saveDailySessionDraft(db: SupabaseClient, owner: string, date: string, revision: string,
  baselineRevision: string | null, draft: unknown): Promise<'saved' | 'stale' | 'unavailable'> {
  if (!contextObject(draft) || draft.date !== date) return 'unavailable'
  try {
    const current = db.from(table).update({ session_draft: draft })
      .eq('user_id', owner).eq('local_date', date).eq('check_in_revision', revision)
    const { data, error } = await (baselineRevision === null ? current.is(draftRevisionColumn, null)
      : current.eq(draftRevisionColumn, baselineRevision)).select(columns)
    if (error || !Array.isArray(data) || data.length > 1) return 'unavailable'
    if (!data.length) return 'stale'
    const row = data[0]
    return contextObject(row) && row.user_id === owner && row.local_date === date && row.check_in_revision === revision
      && stableStringify(row.session_draft) === stableStringify(draft)
      ? 'saved' : 'unavailable'
  } catch {
    return 'unavailable'
  }
}
