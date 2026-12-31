import { afterEach, describe, expect, it, vi } from 'vitest'
import { scoredRows, timedRows } from '../fixtures/whoop-context'
import { projectTodayRecovery } from '@/app/lib/coach/recovery-today-app'
import { readCoachingContext } from '@/app/lib/coach/coaching-context-server'
import { projectContextRecovery } from '@/app/lib/coach/external-recovery-context'
import { contextClient, contextNow, contextRows } from '../fixtures/coaching-context'
import type { ContextSource } from '@/app/lib/coach/coaching-context'

const sleepId = '12345678-1234-1234-1234-123456789abc'
const columns = ['provider_created_at', 'provider_updated_at', 'provider_interval_start', 'provider_interval_end',
  'provider_timezone_offset', 'provider_score_state', 'timing_ingested_at', 'timing_mapping_version', 'timing_provenance']
function project(rows = timedRows(), now = contextNow, day = '2026-10-18', offset = 300) {
  const available = (table: string): ContextSource => ({ status: 'available', rows: rows[table], count: rows[table].length })
  return projectContextRecovery({ connection: available('whoop_tokens'), sync: available('whoop_sync_status'),
    recovery: available('whoop_recovery'), sleep: available('whoop_sleep'), strain: available('whoop_cycles') }, now, day, offset)
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('retained WHOOP timing and local-day freshness', () => {
  it('uses the latest main sleep and associated scored cycle, independently of UTC and batch labels', async () => {
    vi.useFakeTimers(); vi.setSystemTime('2026-10-19T04:59:59Z')
    const rows = scoredRows()
    rows.whoop_sleep.push({ ...rows.whoop_sleep[0], id: 'z', sleep_id: 'other', provider_interval_end: '2026-10-18T08:00:00Z' })
    rows.whoop_sleep.push({ ...rows.whoop_sleep[0], id: 'zz', is_nap: true, provider_interval_end: '2026-10-18T10:00:00Z' })
    const { db, writes } = contextClient(rows)
    const result = await readCoachingContext(db, new URLSearchParams({ tzOffset: '300' }))
    const { recovery, sleep, strain } = result.recovery.metrics
    for (const m of [recovery, sleep, strain]) expect(m).toMatchObject({
      usableAsCurrent: true, currentForLocalDate: '2026-10-18', status: 'current', storedDateStatus: 'historical_label',
      observedAt: null, measurementAgeMs: null,
    })
    expect(recovery.freshness).toMatchObject({ basis: 'linked_sleep_end', at: sleep.intervalEnd })
    expect(sleep.freshness).toMatchObject({ basis: 'sleep_end', at: sleep.intervalEnd })
    expect(strain.freshness).toMatchObject({ basis: 'open_cycle_update', at: strain.providerUpdatedAt })
    expect(result.gaps.filter(gap => gap.startsWith('whoop_'))).toEqual([])
    expect(projectTodayRecovery(result.recovery, 300).status).toBe('fresh')
    expect(writes).not.toHaveBeenCalled()
  })

  it('shows the new local day east of UTC while retaining the prior UTC label', () => {
    const rows = scoredRows()
    for (const key of ['whoop_sleep', 'whoop_cycles', 'whoop_recovery']) {
      Object.assign(rows[key][0], { provider_updated_at: '2026-10-18T22:15:00Z', timing_ingested_at: '2026-10-18T22:30:00Z' })
      if (key !== 'whoop_recovery') Object.assign(rows[key][0], {
        provider_timezone_offset: '+09:00', provider_interval_start: '2026-10-18T14:00:00Z' })
    }
    rows.whoop_sleep[0].provider_interval_end = '2026-10-18T22:00:00Z'
    const result = project(rows, '2026-10-18T23:00:00Z', '2026-10-19', -540)
    expect(projectTodayRecovery(result, -540)).toMatchObject({
      status: 'fresh', currentForLocalDate: '2026-10-19', storedDate: '2026-10-18',
    })
  })

  it('expires at local midnight even with a new sync and a late update to yesterday’s cycle', () => {
    const rows = scoredRows(), now = '2026-10-19T05:00:00Z'
    rows.whoop_sync_status[0].last_sync_at = now
    for (const key of ['whoop_cycles', 'whoop_recovery']) Object.assign(rows[key][0], {
      provider_updated_at: now, timing_ingested_at: now, date: '2026-10-19' })
    const result = project(rows, now, '2026-10-19')
    expect(result.metrics.recovery.status).toBe('stale')
    expect(projectTodayRecovery(result, 300).status).toBe('stale')
    for (const m of Object.values(result.metrics)) expect(m.usableAsCurrent).toBe(false)
  })

  it.each([
    ['whoop_sleep', 'provider_timezone_offset', '-10:00'], ['whoop_sleep', 'is_nap', true],
    ['whoop_sleep', 'provider_score_state', 'PENDING_SCORE'], ['whoop_sleep', 'provider_interval_end', '2026-10-18T11:00:00Z'],
    ['whoop_sleep', 'user_id', 'other'], ['whoop_sync_status', 'status', 'error'],
    ['whoop_sync_status', 'last_sync_at', '2026-10-17T11:00:00Z'],
  ] as const)('does not upgrade ambiguous or ineligible %s.%s', (table, key, value) => {
    const rows = scoredRows(); rows[table][0][key] = value
    for (const m of Object.values(project(rows).metrics)) expect(m.usableAsCurrent).toBe(false)
  })

  it.each([
    ['whoop_recovery', 'cycle_id', 13, 'recovery'], ['whoop_recovery', 'recovery_score', 72, 'recovery'],
    ['whoop_recovery', 'provider_sleep_id', '11245678-1234-1234-1234-123456789abc', 'recovery'],
    ['whoop_cycles', 'cycle_id', 15, 'strain'], ['whoop_cycles', 'strain', 22, 'strain'],
    ['whoop_cycles', 'provider_interval_end', '2026-10-18T10:00:00Z', 'strain'],
    ['whoop_cycles', 'timing_ingested_at', '2026-10-18T12:00:00.000001Z', 'strain'],
  ] as const)('withholds only the affected score for %s.%s', (table, key, value, kind) => {
    const rows = scoredRows(); rows[table][0][key] = value
    const result = project(rows)
    for (const [name, m] of Object.entries(result.metrics)) expect(m.usableAsCurrent).toBe(name !== kind)
    expect(projectTodayRecovery(result, 300).status).not.toBe('fresh')
  })

  it.each(['12', '-12', '-9007199254740991', '9007199254740991'])('accepts canonical stored TEXT cycle IDs through owned SELECTs (%s)', async id => {
    vi.useFakeTimers(); vi.setSystemTime(contextNow)
    const rows = timedRows(); rows.whoop_recovery[0].cycle_id = id; rows.whoop_cycles[0].cycle_id = id
    rows.whoop_sleep[0].provider_cycle_id = id
    const { db, writes } = contextClient(rows)
    const result = await readCoachingContext(db, new URLSearchParams({ tzOffset: '0' }))
    expect(result.recovery.metrics.sleep.providerTiming).toMatchObject({ status: 'recorded', sourceLink: { cycleId: id } })
    for (const kind of ['recovery', 'strain'] as const) {
      expect(result.recovery.metrics[kind].record?.cycle_id).toBe(id)
      expect(result.recovery.metrics[kind].providerTiming).toMatchObject({ status: 'recorded', issues: [] })
      expect(result.recovery.metrics[kind].usableAsCurrent).toBe(kind === 'strain')
    }
    expect(writes).not.toHaveBeenCalled()
  })
  it.each(['0', '-0', '-01', '-9007199254740992', '+12', '012', '12.0', '1e1', ' 12', '12 ', '9007199254740992', '', null, 1.1])('rejects noncanonical/unsafe stored cycle ID %s', id => {
    const rows = timedRows(); rows.whoop_recovery[0].cycle_id = id; rows.whoop_cycles[0].cycle_id = id
    for (const kind of ['recovery', 'strain'] as const) expect(project(rows).metrics[kind].providerTiming)
      .toMatchObject({ status: 'invalid', issues: ['source_identity_invalid'] })
  })
  it('exposes all populated facts through query-respecting owner SELECTs, retaining precision and legitimate nulls', async () => {
    vi.useFakeTimers(); vi.setSystemTime(contextNow)
    const rows = timedRows(), { db, traces, writes } = contextClient(rows)
    const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(Error('Forbidden network'))
    const r = (await readCoachingContext(db, new URLSearchParams({ tzOffset: '300' }))).recovery
    expect(r.viewVersion).toBe('external-recovery-timing-3')
    expect(r.metrics.recovery).toMatchObject({ providerCreatedAt: rows.whoop_recovery[0].provider_created_at,
      providerUpdatedAt: rows.whoop_recovery[0].provider_updated_at, lastRecordIngestedAt: rows.whoop_recovery[0].timing_ingested_at,
      intervalStart: null, intervalEnd: null, providerTimezoneOffset: null,
      providerTiming: { status: 'recorded', mappingVersion: 'whoop_timing_owner_v1', scoreState: 'SCORED', issues: [],
        provenance: rows.whoop_recovery[0].timing_provenance, sourceLink: { sleepId, cycleId: null, verification: 'not_joined' } } })
    expect(r.metrics.sleep).toMatchObject({ intervalStart: rows.whoop_sleep[0].provider_interval_start,
      intervalEnd: rows.whoop_sleep[0].provider_interval_end, providerTimezoneOffset: '-05:00',
      providerTiming: { status: 'recorded', sourceLink: { cycleId: '12', verification: 'matched_cycle' } } })
    expect(r.metrics.strain).toMatchObject({ intervalEnd: null, providerTiming: { status: 'recorded', issues: [] } })
    for (const metric of Object.values(r.metrics)) expect(metric).toMatchObject({ observedAt: null,
      capturedAt: null, measurementAgeMs: null, sourceDateBasis: 'UTC' })
    expect(r.metrics.recovery.usableAsCurrent).toBe(false)
    expect(r.localDayAlignment).toBe('partial'); expect(r.batch.schedulerExecutionVerified).toBe(false)
    const recoveryReads = traces.filter(t => ['whoop_recovery', 'whoop_sleep', 'whoop_cycles'].includes(t.table)
      && !t.columns.split(',').includes('kilojoules'))
    expect(recoveryReads).toHaveLength(6)
    for (const trace of recoveryReads) {
      for (const column of columns) expect(trace.columns.split(',')).toContain(column)
      expect(trace.limit).toBe(1)
    }
    expect(writes).not.toHaveBeenCalled(); expect(network).not.toHaveBeenCalled()
  })
  it.each(['omitted', 'null'])('preserves %s legacy timing without fallback from storage, date, batch or clock', mode => {
    const rows = contextRows()
    if (mode === 'null') for (const table of ['whoop_recovery', 'whoop_sleep', 'whoop_cycles']) for (const key of columns) rows[table][0][key] = null
    for (const m of Object.values(project(rows).metrics)) expect(m).toMatchObject({ providerCreatedAt: null, providerUpdatedAt: null,
      intervalStart: null, intervalEnd: null, providerTimezoneOffset: null, lastRecordIngestedAt: null,
      providerTiming: { status: 'unrecorded', mappingVersion: null, provenance: null, issues: [] } })
  })
  it.each(['provider_updated_at', 'timing_ingested_at', 'provider_score_state', 'timing_mapping_version', 'timing_provenance', 'provider_sleep_id', 'provider_interval_end'])('retains valid individual facts in a partial snapshot missing %s', key => {
    const rows = timedRows(); delete rows.whoop_recovery[0][key]
    expect(project(rows).metrics.recovery).toMatchObject({ providerCreatedAt: rows.whoop_recovery[0].provider_created_at,
      providerTiming: { status: 'partial', issues: [key + '_missing'] } })
  })
  it.each(['provider_interval_start', 'provider_interval_end', 'provider_timezone_offset', 'provider_cycle_id'])('does not certify a sleep snapshot missing %s', key => {
    const rows = timedRows(); rows.whoop_sleep[0][key] = null
    expect(project(rows).metrics.sleep.providerTiming).toMatchObject({ status: 'partial', issues: [key + '_missing'] })
    expect(project(rows).metrics.sleep.providerCreatedAt).toBe(rows.whoop_sleep[0].provider_created_at)
  })
  it.each(['2026-02-30T10:00:00Z', '2026-10-18', '2026-10-18T10:00:00', '2026-10-18T24:00:00Z',
    '2026-10-18T10:00:00-00:00', '2026-10-18T10:00:00+14:01', '0000-01-01T00:00:00Z', 10, '2026-10-18T10:00:00.1234567Z'])('rejects invalid provider timestamp %s without erasing another valid fact', value => {
    const rows = timedRows(); rows.whoop_recovery[0].provider_created_at = value
    expect(project(rows).metrics.recovery).toMatchObject({ providerCreatedAt: null, providerUpdatedAt: rows.whoop_recovery[0].provider_updated_at,
      providerTiming: { status: 'invalid', issues: ['provider_created_at_invalid'] } })
  })
  it('reports future timing at one microsecond after the read clock, while retaining the timestamp as a fact', () => {
    const rows = timedRows(); rows.whoop_recovery[0].timing_ingested_at = '2026-10-18T12:00:00.000001Z'
    expect(project(rows).metrics.recovery).toMatchObject({ usableAsCurrent: false, lastRecordIngestedAt: rows.whoop_recovery[0].timing_ingested_at,
      providerTiming: { status: 'future', issues: ['timing_ingested_at_future'] } })
  })
  it.each([
    ['provider_updated_at', '2026-10-18T10:10:00.123455Z'],
    ['timing_ingested_at', '2026-10-18T10:10:00.123456Z'],
    ['provider_interval_end', '2026-10-18T01:00:00.123455Z'],
    ['provider_interval_end', '2026-10-18T11:00:00.123457Z'],
  ])('does not certify reversed/incoherent microsecond ordering %s', (key, value) => {
    const rows = timedRows(); rows.whoop_sleep[0][key] = value
    expect(project(rows).metrics.sleep.providerTiming).toMatchObject({ status: 'invalid', issues: ['snapshot_order_invalid'] })
    expect(project(rows).metrics.sleep.providerCreatedAt).toBe(rows.whoop_sleep[0].provider_created_at)
  })
  it('distinguishes missing sleep end from a valid open cycle and rejects recovery intervals', () => {
    const rows = timedRows(); rows.whoop_sleep[0].provider_interval_end = null
    expect(project(rows).metrics.sleep.providerTiming.status).toBe('partial')
    expect(project(rows).metrics.strain.providerTiming.status).toBe('recorded')
    rows.whoop_recovery[0].provider_interval_start = rows.whoop_sleep[0].provider_interval_start
    expect(project(rows).metrics.recovery).toMatchObject({ intervalStart: null,
      providerTiming: { status: 'invalid', issues: ['recovery_interval_or_timezone_invalid'] } })
  })
  it.each(['provider_score_state', 'timing_mapping_version', 'timing_provenance', 'provider_sleep_id'])('rejects unrecognized %s metadata without exposing raw instruction text', key => {
    const rows = timedRows(); rows.whoop_recovery[0][key] = key === 'timing_provenance' ? { source: 'private-instruction'.repeat(10000) } : 'private-instruction'
    const result = project(rows)
    expect(result.metrics.recovery.providerTiming.status).toBe('invalid')
    expect(JSON.stringify(result)).not.toContain('private-instruction')
  })
  it('whitelists provenance keys and keeps source links explicitly unjoined even when latest IDs differ', () => {
    const rows = timedRows(); (rows.whoop_sleep[0].timing_provenance as Record<string, unknown>).private = { instruction: 'secret-provenance' }
    rows.whoop_sleep[0].provider_cycle_id = '13'
    const result = project(rows)
    expect(result.metrics.sleep.providerTiming).toMatchObject({ status: 'recorded', sourceLink: { cycleId: '13', verification: 'not_joined' } })
    expect(JSON.stringify(result)).not.toContain('secret-provenance')
  })
  it.each([...columns, 'provider_sleep_id'])('fences a changed retained recovery %s on the second read', async key => {
    vi.useFakeTimers(); vi.setSystemTime(contextNow)
    const rows = timedRows(), { db } = contextClient(rows, { onRead: (table, read) => {
      if (table === 'whoop_recovery' && read === 2) rows.whoop_recovery[0][key] = 'changed-during-read'
    } })
    await expect(readCoachingContext(db, new URLSearchParams({ tzOffset: '0' }))).rejects.toMatchObject({ status: 409 })
  })
  it.each(['whoop_recovery', 'whoop_sleep', 'whoop_cycles'])('rejects populated foreign-owner %s without output or writes', async table => {
    vi.useFakeTimers(); vi.setSystemTime(contextNow)
    const rows = timedRows(); rows[table][0].user_id = 'foreign-owner'
    const { db, writes } = contextClient(rows, { foreignRows: true })
    await expect(readCoachingContext(db, new URLSearchParams({ tzOffset: '0' }))).rejects.toMatchObject({ status: 503 })
    expect(writes).not.toHaveBeenCalled()
  })
})
