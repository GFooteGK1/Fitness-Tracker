import type { SupabaseClient } from '@supabase/supabase-js'
import { readStoredDecimal } from './owned-nutrition-read'
import { calculateTargetCalories, validateTargets } from './target-management'
import { measurementUuid } from './body-composition/measurements'

export const editableTargetFields = ['targetProtein', 'targetCarbs', 'targetFat', 'tolerancePct'] as const
type TargetPatch = Partial<Record<typeof editableTargetFields[number], number>>
type TargetValues = Required<TargetPatch> & { targetCalories: number }

export function proposedTargets(current: TargetValues, patch: TargetPatch) {
  const next = { ...current, ...patch }
  for (const field of editableTargetFields) {
    const value = next[field]
    if (!Number.isFinite(value) || value > (field === 'tolerancePct' ? 100 : 9999.99) ||
      value < (field === 'tolerancePct' ? 0 : 0.01)) return null
    if (Object.hasOwn(patch, field)) next[field] = Math.round(value * 100) / 100
  }
  if (editableTargetFields.slice(0, 3).some(field => next[field] !== current[field])) {
    next.targetCalories = calculateTargetCalories(next.targetProtein, next.targetCarbs, next.targetFat)
  }
  return validateTargets(next).isValid && next.targetCalories < 100_000 ? next : null
}

export async function readTargetsForEdit(db: SupabaseClient, owner: string) {
  const { data, error } = await db.from('daily_targets')
    .select('user_id,target_protein,target_carbs,target_fat,target_calories,tolerance_pct,nutrition_revision,updated_at')
    .eq('user_id', owner).maybeSingle()
  if (error) throw error
  if (!data) return null
  const { nutrition_revision: revision, updated_at: updatedAt } = data
  if (data.user_id !== owner || typeof revision !== 'string' || !measurementUuid.test(revision)
    || typeof updatedAt !== 'string' || !Number.isFinite(Date.parse(updatedAt))) throw new Error('Invalid target revision')
  const targetProtein = readStoredDecimal(data.target_protein), targetCarbs = readStoredDecimal(data.target_carbs)
  const targetFat = readStoredDecimal(data.target_fat), targetCalories = readStoredDecimal(data.target_calories)
  const tolerancePct = readStoredDecimal(data.tolerance_pct)
  if (targetProtein === null || targetCarbs === null || targetFat === null || targetCalories === null || tolerancePct === null) {
    throw new Error('Invalid saved targets')
  }
  const values = { targetProtein, targetCarbs, targetFat, targetCalories, tolerancePct }
  if (!proposedTargets(values, {})) throw new Error('Invalid saved targets')
  return { revision, updatedAt, values }
}

export function matchesTargetEdit(current: NonNullable<Awaited<ReturnType<typeof readTargetsForEdit>>>, revision: string, values: TargetValues) {
  return current.revision === revision
    && [...editableTargetFields, 'targetCalories' as const].every(field => current.values[field] === values[field])
}

export async function saveOwnedTargetEdit(db: SupabaseClient, owner: string, expected: string, revision: string, values: TargetValues) {
  const { data, error } = await db.from('daily_targets').update({
    target_protein: values.targetProtein, target_carbs: values.targetCarbs, target_fat: values.targetFat,
    target_calories: values.targetCalories, tolerance_pct: values.tolerancePct, nutrition_revision: revision,
  }).eq('user_id', owner).eq('nutrition_revision', expected).select('user_id').maybeSingle()
  if (error) throw error
  const current = await readTargetsForEdit(db, owner)
  if (current?.revision === revision) {
    if ((data && data.user_id !== owner) || !matchesTargetEdit(current, revision, values)) {
      throw new Error('Target readback mismatch')
    }
    return { status: 'saved', targets: current } as const
  }
  return { status: 'conflict' } as const
}
