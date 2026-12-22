import { randomUUID } from 'node:crypto'
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'
import { legacySociusTodayResourceUris, sociusTodayResource, sociusTodayTool } from './socius-today-app'

type Stage = 'initialize' | 'initialized' | 'tools_list' | 'resources_list' | 'today_launch' | 'today_resource'
  | 'other' | 'batch' | 'unobserved'

function classify(message: JSONRPCMessage): Stage {
  if (!('method' in message)) return 'other'
  switch (message.method) {
    case 'initialize': return 'initialize'
    case 'notifications/initialized': return 'initialized'
    case 'tools/list': return 'tools_list'
    case 'resources/list': return 'resources_list'
    case 'tools/call': {
      const args = message.params?.arguments
      return message.params?.name === sociusTodayTool.name && args && typeof args === 'object'
        && !Array.isArray(args) && Object.keys(args).length === 0 ? 'today_launch' : 'other'
    }
    case 'resources/read': {
      const uri = message.params?.uri
      return typeof uri === 'string' && (uri === sociusTodayResource.uri || legacySociusTodayResourceUris.includes(uri))
        ? 'today_resource' : 'other'
    }
    default: return 'other'
  }
}

export type CoachingMcpTiming = NonNullable<ReturnType<typeof startCoachingMcpTiming>>

/** One bounded metadata record per completed request. This deadline is unset by default. */
export function startCoachingMcpTiming() {
  const enteredAtMs = Date.now()
  const deadline = Date.parse(process.env.SOCIUS_MCP_TIMING_UNTIL ?? '')
  const remainingMs = deadline - enteredAtMs
  if (!(remainingMs > 0 && remainingMs <= 10 * 60_000)) return
  const requestId = randomUUID()
  const started = performance.now()
  const elapsed = () => Math.round((performance.now() - started) * 10) / 10
  let stage: Stage = 'unobserved'
  let authCompletedAfterMs: number | null = null
  let parsedAfterMs: number | null = null

  return {
    authCompleted() { authCompletedAfterMs = elapsed() },
    observe(message: JSONRPCMessage) {
      if (parsedAfterMs !== null) {
        stage = 'batch'
        return
      }
      parsedAfterMs = elapsed()
      stage = classify(message)
    },
    finish() {
      if (Date.now() >= deadline) return
      const respondedAfterMs = elapsed()
      try {
        console.info(JSON.stringify({ event: 'socius_mcp_timing', requestId, stage,
          enteredAtMs, authCompletedAfterMs, parsedAfterMs, respondedAfterMs }))
      } catch { /* Diagnostics should leave the response independent of the log sink. */ }
    },
  }
}
