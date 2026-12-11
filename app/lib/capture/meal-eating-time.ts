import type { CaptureProvenance } from './contracts'
import { parseWhoopProviderInstant } from '../whoop/provider-timing'

const prefix = 'socius:athlete-reported-eating-time:v1:'

/** Bind the report to an instant so a copied or changed timestamp cannot inherit it. */
function reference(timestamp: unknown) {
  const instant = parseWhoopProviderInstant(timestamp)
  return instant ? prefix + instant.us.toString() : null
}

export function hasBoundEatingTime(provenance: unknown, timestamp: unknown) {
  if (!provenance || typeof provenance !== 'object') return false
  const value = provenance as { schemaVersion?: unknown; fields?: { meal_timestamp?: { origin?: unknown; sourceReferences?: unknown } } }
  const field = value.fields?.meal_timestamp
  const expected = reference(timestamp)
  return Boolean(expected && value.schemaVersion === 1 && field?.origin === 'athlete_reported' &&
    Array.isArray(field.sourceReferences) && field.sourceReferences.includes(expected))
}

export function bindEatingTime(provenance: CaptureProvenance, timestamp: unknown) {
  const field = provenance.fields.meal_timestamp
  if (!field) return
  const refs = field.sourceReferences.filter(item => !item.startsWith(prefix))
  const expected = reference(timestamp)
  provenance.fields.meal_timestamp = { ...field,
    sourceReferences: expected && field.origin === 'athlete_reported' && refs.length < 30 ? [...refs, expected] : refs }
}
