import { contextRows } from './coaching-context'

export function timedRows(rows = contextRows()) {
  for (const [table, role] of [['whoop_recovery', 'none'], ['whoop_sleep', 'sleep'], ['whoop_cycles', 'cycle']]) {
    Object.assign(rows[table][0], { provider_created_at: '2026-10-18T05:10:00.123456-05:00',
      provider_updated_at: '2026-10-18T10:10:00.123457Z', timing_ingested_at: '2026-10-18T11:00:00.123456Z',
      provider_interval_start: role === 'none' ? null : '2026-10-18T01:00:00.123456Z',
      provider_interval_end: role === 'sleep' ? '2026-10-18T09:00:00.123456Z' : null,
      provider_timezone_offset: role === 'none' ? null : '-05:00', provider_score_state: 'SCORED',
      timing_mapping_version: 'whoop_timing_owner_v1', timing_provenance: { source: 'provider_payload', intervalRole: role,
        legacyDate: 'unchanged_not_measurement_day', observationTime: 'not_assigned' } })
  }
  rows.whoop_recovery[0].provider_sleep_id = '12345678-1234-1234-1234-123456789abc'
  rows.whoop_sleep[0].sleep_id = rows.whoop_recovery[0].provider_sleep_id
  rows.whoop_sleep[0].provider_cycle_id = '12'
  return rows
}

export function scoredRows(rows = contextRows()) {
  timedRows(rows)
  Object.assign(rows.whoop_recovery[0].timing_provenance as object, { scoreSnapshot: { recoveryScore: 71 } })
  return rows
}
