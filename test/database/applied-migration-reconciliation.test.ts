import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { recommendationFixture } from './recommendation-fixture'
import manifest from '../../docs/verification/llm-coaching-context/applied-migration-reconciliation-manifest.json'
import rollout from '../../docs/verification/llm-coaching-context/activity-measurement-rollout-manifest.json'

const directory = 'supabase/migrations'
const files = readdirSync(directory).filter(file => file.endsWith('.sql')).sort()
// The dated rollout ledger stays immutable. Later forward migrations are pending in that snapshot.
const newPending = [
  '20261107170516_target_tolerance_capacity.sql',
  '20261121195138_protect_whoop_provider_version.sql',
  '20261122002519_coach_daily_checkins.sql',
  '20261122135004_coach_daily_checkin_ratings.sql',
  '20261123130203_mcp_coaching_requirements.sql',
  '20261126132624_coach_daily_session_draft.sql',
  '20261128031405_personal_record_rep_maxes.sql',
  '20261129232122_workout_save_outcome_journal.sql',
  '20261208123604_body_composition_measurements.sql',
  '20261209003416_preserve_whoop_cycle_energy_precision.sql',
  '20261210233500_chatgpt_nutrition_weigh_ins.sql',
  '20261220224700_linked_coaching_goal.sql',
  '20261221151500_daily_programming.sql',
  '20261222133000_chat_training_weeks.sql',
  '20270101170000_coach_daily_notes.sql',
]
// Offline comparison only. This never connects to a database or repairs history.
function pending(local: string[], applied: { version: string; name: string }[]) {
  const entries = local.map(file => {
    const match = /^(\d{14})_(.+)\.sql$/.exec(file)
    if (!match) throw new Error(`Invalid migration filename: ${file}`)
    return { version: match[1], name: match[2], file }
  })
  for (const group of [entries, applied]) {
    if (new Set(group.map(row => row.version)).size !== group.length) throw new Error('Duplicate version')
  }
  for (const row of applied) {
    if (!entries.some(entry => entry.version === row.version && entry.name === row.name)) {
      throw new Error(`Unreconciled applied migration: ${row.version}`)
    }
  }
  return entries.filter(entry => !applied.some(row => row.version === entry.version)).map(entry => entry.file)
}

describe('read-only historical migration source reconciliation', () => {
  it('preserves the exact recorded UTF-8 bytes under their original versions and names', () => {
    expect(manifest.recovered.map(row => row.version)).toEqual(['20261018220557', '20261019154246'])
    for (const row of manifest.recovered) {
      const bytes = readFileSync(row.path)
      expect(bytes.byteLength).toBe(row.bytes)
      expect(createHash('md5').update(bytes).digest('hex')).toBe(row.md5)
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(row.sha256)
      expect(row.recordedStatementCount).toBe(1)
      expect(row.path).toBe(`${directory}/${row.version}_${row.name}.sql`)
    }
    const hook = readFileSync(manifest.recovered[0].path, 'utf8')
    const binding = /#>>\s*'\{claims,client_id\}'\s*=\s*'([^']+)'/.exec(hook)![1]
    expect(binding).toMatch(/^[0-9a-f-]{36}$/)
    expect(hook.replace(binding, '__SOCIUS_REGISTERED_CLIENT_UUID__')).toBe(
      readFileSync('docs/plans/socius-mcp-audience-hook.sql.template', 'utf8').replaceAll('\r\n', '\n'))
    const normalize = (value: string) => value.replace(/\s+/g, ' ').trim()
    expect(normalize(readFileSync(manifest.recovered[1].path, 'utf8'))).toBe(
      normalize(readFileSync('docs/proposals/recovery-timing-owner/add-provider-timing.sql', 'utf8')))
  })

  it('matches the genuine applied version without leaving the original SQL pending for a second application', () => {
    expect(manifest.applied).toHaveLength(48)
    expect(manifest.pending).toEqual(['20261022131056_activity_measurement_corrections.sql'])
    expect(rollout.applied).toEqual([...manifest.applied, {
      version: '20261022164908', name: 'activity_measurement_corrections',
    }])
    expect(rollout.pending).toEqual([])
    expect(pending(files, rollout.applied)).toEqual(newPending)
    const original = rollout.migration.previousPath.split('/').at(-1)!
    const applied = rollout.migration.path.split('/').at(-1)!
    expect(original).toBe(manifest.pending[0])
    expect(rollout.migration.version).toBe('20261022164908')
    expect(rollout.migration.name).toBe('activity_measurement_corrections')
    expect(applied).toBe(`${rollout.migration.version}_${rollout.migration.name}.sql`)
    expect(files).not.toContain(original)
    expect(files.filter(file => file.endsWith('_activity_measurement_corrections.sql'))).toEqual([applied])
    // Negative control: retaining the old file would schedule the same SQL again.
    expect(pending([...files, original].sort(), rollout.applied)).toEqual([original, ...newPending])
    // Bind canonical Git/LF bytes so the same assertion works on Windows and CI.
    const source = readFileSync(rollout.migration.path, 'utf8').replaceAll('\r\n', '\n')
    expect(Buffer.byteLength(source)).toBe(rollout.migration.bytes)
    expect(createHash('sha256').update(source).digest('hex'))
      .toBe('aa79d59d6b83f7d8a00e66cbb51a24b1d4f330b4cf393c65871a9d8d13dbd4a5')
    expect(createHash('sha256').update(source).digest('hex')).toBe(rollout.migration.sha256)
    expect(createHash('md5').update(source).digest('hex')).toBe(rollout.migration.md5)
    expect(() => pending([...files, files[0]], rollout.applied)).toThrow('Duplicate')
    expect(() => pending(files, [...rollout.applied, rollout.applied[0]])).toThrow('Duplicate')
    expect(() => pending(files.slice(1), rollout.applied)).toThrow('Unreconciled')
    expect(() => pending(files, [{ ...rollout.applied[0], name: 'wrong_name' }])).toThrow('Unreconciled')
  })

  it('replays the maintained legacy bootstrap and every later tracked migration in order on disposable PostgreSQL', async () => {
    // The repository predates versioned migrations: this is an explicit maintained
    // legacy bootstrap, not a claim that supabase db reset can rebuild platform Auth.
    const db = await recommendationFixture()
    try {
      await db.exec(`CREATE ROLE supabase_auth_admin;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;`)
      const tail = files.filter(file => file.slice(0, 14) > '20260918050000')
      const applied = new Set<string>()
      for (const file of tail) {
        await db.exec(readFileSync(`${directory}/${file}`, 'utf8'))
        applied.add(file)
      }
      expect(tail).toContain(manifest.recovered[0].path.split('/').at(-1))
      expect(tail).toContain(manifest.recovered[1].path.split('/').at(-1))
      expect(tail).toContain(rollout.migration.path.split('/').at(-1))
      expect(tail.slice(-newPending.length)).toEqual(newPending)
      // Only SQL actually executed above is considered applied in this local runner.
      const replay = tail.filter(file => !applied.has(file))
      expect(replay).toEqual([])
      const columns = await db.query<{ n: number }>(`SELECT count(*)::int n FROM information_schema.columns
        WHERE table_schema='public' AND table_name IN('whoop_recovery','whoop_sleep','whoop_cycles')
        AND (column_name LIKE 'provider_%' OR column_name LIKE 'timing_%')`)
      expect(columns.rows).toEqual([{ n: 29 }])
      const acl = await db.query(`SELECT role,has_function_privilege(role,
        'public.socius_mcp_audience_hook(jsonb)','EXECUTE') allowed
        FROM (VALUES ('anon'),('authenticated'),('service_role'),('supabase_auth_admin')) roles(role)`)
      expect(acl.rows).toEqual([
        { role: 'anon', allowed: false }, { role: 'authenticated', allowed: false },
        { role: 'service_role', allowed: true }, { role: 'supabase_auth_admin', allowed: true },
      ])
      const mutationACL = await db.query(`SELECT has_function_privilege('authenticated',
        'public.mutate_capture_activity(text,uuid,integer,text,jsonb,jsonb,jsonb,boolean,boolean)','EXECUTE') allowed`)
      expect(mutationACL.rows).toEqual([{ allowed: false }])
      // Historical ADD COLUMN is intentionally non-idempotent: version-aware
      // deployment must skip it, rather than modifying the source with IF NOT EXISTS.
      await expect(db.exec(readFileSync(manifest.recovered[1].path, 'utf8'))).rejects.toThrow()
      await db.exec('ROLLBACK')
    } finally { await db.close() }
  }, 60_000)
})
