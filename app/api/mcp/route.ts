import { coachingOAuthConfig, coachingOAuthDiscovery, coachingOAuthError } from '@/app/lib/auth/coaching-oauth'
import { handleCoachingMcp } from '@/app/lib/coach/coaching-mcp-http'
import { startCoachingMcpTiming } from '@/app/lib/coach/coaching-mcp-timing'
import { CoachingContextError } from '@/app/lib/coach/coaching-context'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export async function POST(request: Request) {
  const timing = request.method === 'POST' ? startCoachingMcpTiming() : undefined
  try {
    const discovery = coachingOAuthDiscovery()
    if (request.method === 'POST' && !request.headers.has('authorization')) return coachingOAuthError(new CoachingContextError(401, 'Socius connection authorization required'), discovery)
    return await handleCoachingMcp(request, coachingOAuthConfig(), undefined, timing)
  }
  catch (error) { return coachingOAuthError(error) }
  finally { timing?.finish() }
}
export const GET = POST
export const DELETE = POST
