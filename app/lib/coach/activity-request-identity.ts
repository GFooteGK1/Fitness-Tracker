import { createHash } from 'node:crypto'
import { canonicalActivityJson, type ActivityToolName } from './activity-record-contract'

export function activityRequestKey(id: string) {
  return `mcp-activity:${id.toLowerCase()}`
}

export function activityRequestFingerprint(name: ActivityToolName, input: unknown) {
  return createHash('sha256').update(canonicalActivityJson({ name, input })).digest('hex')
}
