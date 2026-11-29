import { readWorkoutOutcomes } from '@/app/lib/coach/workout-outcome-journal'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function GET(request: Request) {
  return readWorkoutOutcomes(request)
}