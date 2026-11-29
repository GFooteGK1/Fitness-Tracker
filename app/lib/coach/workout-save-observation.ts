import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { verifyWorkoutSave } from './workout-save-verification'
import { appendWorkoutOutcome, workoutOutcomeScope } from './workout-outcome-journal'

/** Called only after tool authorization, input validation, and the independent subject check. */
export function startWorkoutSaveObservation(db: SupabaseClient, owner: string, input: Record<string, any>, startedAt: number) {
  const scope = workoutOutcomeScope(owner)
  if (!scope) return
  const attemptId = randomUUID()
  return async (requestStatus: 'completed' | 'rejected' | 'unconfirmed') => {
    // Measure the tool's save path through its result or error, excluding monitoring I/O.
    const elapsedMs = Math.max(0, Math.round(performance.now() - startedAt))
    try {
      const outcome = await verifyWorkoutSave(db, owner, input)
      if (await appendWorkoutOutcome(scope, {
        operationId: input.requestId, attemptId, outcome, requestStatus, elapsedMs, observedAt: new Date().toISOString(),
      })) return
    } catch {
      // An observation transport failure must preserve the original save result.
    }
    console.error('[SociusFit] Workout outcome journal unavailable', { attemptId })
  }
}
