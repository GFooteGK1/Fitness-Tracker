import type { PGlite } from '@electric-sql/pglite'
import type { SupabaseClient } from '@supabase/supabase-js'
import { recommendationFixture } from './recommendation-fixture'
import { sqlFile } from './fixture'

/** Real PostgreSQL SQL/RLS behind the unmodified adapter; no success-shaped RPC mocks. */
export async function mcpActivityFixture(corrections = true) {
  const db = await recommendationFixture()
  const mealTimingCheck = sqlFile('docs/migrations/complete-holistic-migration.sql')
    .match(/ALTER TABLE meals ADD CONSTRAINT check_valid_meal_timing[^;]+;/)?.[0]
  if (!mealTimingCheck) throw new Error('Missing canonical meal timing constraint')
  await db.exec(mealTimingCheck)
  await db.exec(sqlFile('supabase/migrations/20260926120000_workout_save_recovery.sql'))
  if (corrections) await db.exec(sqlFile('supabase/migrations/20261022164908_activity_measurement_corrections.sql'))
  return db
}
export function mcpOwnerClient(sql: PGlite, owner: string) {
  const calls: string[] = []
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: owner } }, error: null }) },
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push(name)
      try {
        const result = await sql.query<any>(`SELECT public.${name}(${Object.keys(args).map((key, i) => `${key} => $${i + 1}`).join(',')}) result`, Object.values(args))
        return { data: result.rows[0].result, error: null }
      } catch (error: any) { return { data: null, error: { code: error.code, message: error.message } } }
    },
    from: (table: string) => {
      let exactCount = false, columns = '*', signal: AbortSignal | undefined
      const filters: Array<[string, unknown, 'eq' | 'in']> = []
      const query = {
        select: (value: string, options?: { count?: string }) => { columns = value; exactCount = options?.count === 'exact'; return query },
        eq: (key: string, value: unknown) => { filters.push([key, value, 'eq']); return query },
        in: (key: string, values: unknown[]) => { filters.push([key, values, 'in']); return query },
        abortSignal: (value: AbortSignal) => { signal = value; return query },
        maybeSingle: () => execute(true),
        then: (resolve: any, reject: any) => execute(false).then(resolve, reject),
      }
      async function execute(single: boolean) {
        try {
          signal?.throwIfAborted()
          // PostgREST returns JSON numeric values, unlike the native NUMERIC text codec.
          // Translate only simple JSON-preserving PostgREST leaf aliases to SQL.
          const selection = columns.split(',').map(column => {
            const leaf = /^([a-z_]\w*):([a-z_]\w*)->([a-z_]\w*)$/i.exec(column)
            return leaf ? `${leaf[2]}->'${leaf[3]}' AS ${leaf[1]}` : column
          }).join(',')
          const result = await sql.query<{ value: Record<string, unknown> }>(`SELECT to_jsonb(q) value FROM (SELECT ${selection} FROM public.${table} WHERE ${filters.map(([key, , operator], i) => operator === 'in' ? `${key}=ANY($${i + 1})` : `${key}=$${i + 1}`).join(' AND ')}) q`, filters.map(([, value]) => value))
          if (single && result.rows.length > 1) return { data: null, error: { code: 'PGRST116' } }
          return { data: single ? result.rows[0]?.value ?? null : result.rows.map(row => row.value), error: null, count: exactCount ? result.rows.length : null }
        } catch (error: any) { return { data: null, error: { code: error.code, message: error.message } } }
      }
      return query
    },
  }
  return { db: client as unknown as SupabaseClient, calls }
}
