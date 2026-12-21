import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCoachingContextMcpServer } from '../../app/lib/coach/coaching-context-mcp'
import { readMonthlyTrainingAdherence } from '../../app/lib/coach/monthly-training-adherence'
import { readMonthlyTrainingExposure } from '../../app/lib/coach/monthly-training-exposure'

vi.mock('../../app/lib/coach/monthly-training-adherence', () => ({
  readMonthlyTrainingAdherence: vi.fn(async () => ({ status: 'available', baselineLink: 'referenced', totals: { completedLinked: 2 } })),
}))
vi.mock('../../app/lib/coach/monthly-training-exposure', () => ({
  readMonthlyTrainingExposure: vi.fn(async () => ({ status: 'partial', muscles: [{ muscle: 'quadriceps' }] })),
}))

const toolName = 'get_monthly_training_review'
const owner = '10000000-0000-4000-8000-000000000001'
const policy = {
  clientId: 'synthetic-client',
  issuer: 'https://synthetic-auth.invalid',
  resource: 'https://synthetic.invalid/api/mcp',
}

async function withMonthlyReviewHost(dbUser: string, exercise: (client: Client, db: SupabaseClient) => Promise<void>) {
  const db = {
    auth: { getUser: vi.fn(async () => ({ error: null, data: { user: { id: dbUser } } })) },
    from: vi.fn(),
    rpc: vi.fn(),
  } as unknown as SupabaseClient
  const principal = { ...policy, subject: owner, role: 'authenticated', expiresAt: Date.now() + 60_000 }
  const server = createCoachingContextMcpServer(async () => ({ principal, db }), policy, { writesEnabled: false })
  const client = new Client({ name: 'monthly-training-review-test', version: '1.0.0' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  try {
    await server.connect(serverTransport)
    await client.connect(clientTransport)
    await exercise(client, db)
    for (const [name] of vi.mocked(db.rpc).mock.calls) expect(name).toBe('read_daily_programming')
  } finally {
    await client.close()
    await server.close()
  }
}

describe('monthly training review MCP routing', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime('2026-12-01T03:00:00.000Z')
  })
  afterEach(() => vi.useRealTimers())

  it('exposes a read-only tool and passes the same owner and local month to both readers', async () => {
    await withMonthlyReviewHost(owner, async (client, db) => {
      const { tools } = await client.listTools()
      expect(tools.find(tool => tool.name === toolName)).toMatchObject({
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
        _meta: { securitySchemes: [{ type: 'oauth2', scopes: ['email'] }] },
      })
      expect(client.getInstructions()).toContain('Use get_monthly_training_review')
      const result = await client.callTool({ name: toolName, arguments: { month: '2026-11', timezone: 'America/Chicago' } })
      expect(result.isError).toBe(false)
      expect(result.structuredContent).toMatchObject({
        review: {
          readAt: '2026-12-01T03:00:00.000Z',
          window: { startDate: '2026-11-01', endDate: '2026-11-30', observedThroughDate: '2026-11-30', monthClosed: false },
          adherence: { totals: { completedLinked: 2 } },
          resistanceExposure: { status: 'partial' },
          goalOutcomes: { status: 'not_assessed', improvement: null, reason: 'comparable_observations_not_read' },
        },
      })
      expect(readMonthlyTrainingAdherence).toHaveBeenCalledExactlyOnceWith(
        db, owner, '2026-11-01', '2026-11-30', '2026-11-30', 'America/Chicago', '2026-11-30', '2026-12-01T03:00:00.000Z',
      )
      expect(readMonthlyTrainingExposure).toHaveBeenCalledExactlyOnceWith(
        db, owner, '2026-11-01', '2026-11-30', '2026-11-30', '2026-11-30', '2026-12-01T03:00:00.000Z',
      )
    })
  })

  it('selects all dates in a closed leap-year month', async () => {
    await withMonthlyReviewHost(owner, async client => {
      const result = await client.callTool({ name: toolName, arguments: { month: '2024-02', timezone: 'America/Chicago' } })
      expect(result.structuredContent).toMatchObject({
        review: { window: { startDate: '2024-02-01', endDate: '2024-02-29', observedThroughDate: '2024-02-29', monthClosed: true } },
      })
    })
  })

  it('rejects invalid windows and caller-supplied ownership before reading training data', async () => {
    await withMonthlyReviewHost(owner, async (client, db) => {
      for (const arguments_ of [
        { month: '2026-11', timezone: 'America/Chicago', userId: 'other' },
        { month: '2026-13', timezone: 'America/Chicago' },
        { month: '0000-01', timezone: 'America/Chicago' },
        { month: '2026-12', timezone: 'America/Chicago' },
        { month: '2026-11', timezone: '-06:00' },
      ]) {
        expect((await client.callTool({ name: toolName, arguments: arguments_ })).isError).toBe(true)
      }
      expect(db.auth.getUser).not.toHaveBeenCalled()
      expect(readMonthlyTrainingAdherence).not.toHaveBeenCalled()
      expect(readMonthlyTrainingExposure).not.toHaveBeenCalled()
    })
  })

  it('rejects a database session that disagrees with the verified MCP identity', async () => {
    await withMonthlyReviewHost('10000000-0000-4000-8000-000000000002', async client => {
      const result = await client.callTool({ name: toolName, arguments: { month: '2026-11', timezone: 'America/Chicago' } })
      expect(result).toMatchObject({ isError: true, content: [{ type: 'text', text: 'Authenticated subject mismatch' }] })
      expect(readMonthlyTrainingAdherence).not.toHaveBeenCalled()
      expect(readMonthlyTrainingExposure).not.toHaveBeenCalled()
    })
  })
})
