import type { PGlite } from '@electric-sql/pglite'
import { sqlFile } from './fixture'
import { mcpActivityFixture } from './mcp-activity-fixture'

export async function workoutOutcomeFixture() {
  const sql = await mcpActivityFixture()
  await sql.exec("SET TIME ZONE 'America/Chicago'")
  await sql.exec(sqlFile('supabase/migrations/20261128031405_personal_record_rep_maxes.sql'))
  await sql.exec(sqlFile('supabase/migrations/20261129232122_workout_save_outcome_journal.sql'))
  return sql
}

// A separate PostgREST request runs with the service role. Transaction-local
// role selection restores the authenticated athlete for the next workout RPC.
export function workoutJournalClient(sql: PGlite) {
  return {
    async rpc(name: string, args: Record<string, unknown>) {
      try {
        const result = await sql.transaction(async tx => {
          await tx.exec('SET LOCAL ROLE service_role')
          const named = Object.keys(args).map((key, index) => key + ' => $' + (index + 1)).join(', ')
          const values = Object.values(args)
          if (name === 'read_workout_save_outcomes') {
            // PostgREST serializes timestamptz values to JSON strings.
            const page = await tx.query<{ event: unknown }>('SELECT to_jsonb(e) AS event FROM public.read_workout_save_outcomes(' + named + ') e', values)
            return page.rows.map(row => row.event)
          }
          if (name !== 'append_workout_save_outcome') throw new Error('Unexpected service-role operation')
          return (await tx.query<{ cursor: string }>('SELECT public.append_workout_save_outcome(' + named + ') AS cursor', values)).rows[0].cursor
        })
        return { data: result, error: null }
      } catch (error) {
        return { data: null, error }
      }
    },
  }
}
