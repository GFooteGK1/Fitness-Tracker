import { notFound } from 'next/navigation'
import { isMonthlyReviewStaging } from '@/app/lib/auth/coaching-oauth'
import { createServerClient } from '@/app/lib/auth/supabase-server'
import { CoachingContextError } from '@/app/lib/coach/coaching-context'
import { parseMonthlyTrainingReviewWindow, readMonthlyTrainingReview } from '@/app/lib/coach/monthly-training-review-tool'
import { formatUTCAsLocalDateInZone } from '@/app/lib/timezone-utils'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Monthly training review', robots: { index: false, follow: false } }

const timezone = 'America/Chicago'

export default async function MonthlyReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string | string[] }>
}) {
  if (!isMonthlyReviewStaging()) notFound()

  const db = await createServerClient()
  const { data, error } = await db.auth.getUser()
  if (error || !data.user || data.user.is_anonymous) {
    return (
      <main className="mx-auto max-w-3xl space-y-4 p-5">
        <h1 className="text-2xl font-semibold">Monthly training review</h1>
        <p>Sign in with the staging test account, then return to this page.</p>
        <a className="inline-flex min-h-11 items-center underline" href="/auth/signin">Sign in to staging</a>
      </main>
    )
  }

  const readAt = new Date().toISOString()
  const currentMonth = formatUTCAsLocalDateInZone(readAt, timezone).slice(0, 7)
  const { month = currentMonth } = await searchParams
  let review
  try {
    const window = parseMonthlyTrainingReviewWindow({ month, timezone }, readAt)
    review = await readMonthlyTrainingReview(db, data.user.id, window, readAt)
  } catch (error) {
    if (!(error instanceof CoachingContextError) || error.status !== 400) throw error
  }

  return (
    <main className="mx-auto max-w-3xl space-y-7 p-5">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold">Monthly training review</h1>
        <p>Staging qualification · {timezone}</p>
      </div>
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1">
          Review month
          <input className="min-h-11 rounded-md border px-3 text-base" type="month" name="month"
            required defaultValue={review?.window.month ?? currentMonth} max={currentMonth} />
        </label>
        <button className="min-h-11 rounded-md border px-4" type="submit">Show review</button>
      </form>
      {review ? <ReviewResults review={review} /> : <p role="alert">Choose a valid current or past month.</p>}
    </main>
  )
}

function ReviewResults({ review }: { review: Awaited<ReturnType<typeof readMonthlyTrainingReview>> }) {
  const { adherence, resistanceExposure, goalOutcomes, window, interpretations } = review
  const totals = adherence.totals
  const due = adherence.followThrough
  const sets = adherence.reviewedSets
  const loggedMuscles = resistanceExposure.muscles.filter(muscle => muscle.physicalSets > 0)
  const { counted, coverage } = resistanceExposure

  return (
    <>
      <p>Records from {window.startDate} through {window.observedThroughDate}</p>
      <section aria-labelledby="adherence-heading" className="space-y-2">
        <h2 id="adherence-heading" className="text-xl font-semibold">Scheduled sessions</h2>
        {adherence.status === 'no_accepted_plan' ? <p>No accepted schedule found for this month.</p>
          : adherence.status === 'unavailable' ? <p>Accepted schedule unavailable.</p>
            : adherence.status === 'partial' ? <p>Schedule evidence is incomplete.</p> : null}
        {due && due.sessionsDueForReview > 0 && <p>
          {due.linkedCompletions} linked completions out of {due.sessionsDueForReview} due for review
          {due.recordedCompletionRatio === null ? '' : ` (${new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 }).format(due.recordedCompletionRatio)})`}.
        </p>}
        {totals && <ul className="list-disc space-y-1 pl-5">
          <li>Explicitly skipped: {totals.skipped}</li>
          <li>No linked workout: {totals.noLinkedRecord}</li>
          <li>Unfinalized evidence: {totals.unfinalizedEvidence}</li>
          <li>Unverified completion: {totals.unverifiedCompletion}</li>
          <li>Still open today: {totals.openToday}</li>
          <li>Upcoming: {totals.upcoming}</li>
          <li>Completed outside this month: {totals.completedOutsideMonth}</li>
          <li>Observed days without a verified schedule: {totals.observedDaysWithoutVerifiedSchedule}</li>
        </ul>}
      </section>
      <section aria-labelledby="movements-heading" className="space-y-2">
        <h2 id="movements-heading" className="text-xl font-semibold">Planned and reported sets</h2>
        {!sets || sets.status === 'unavailable' ? <p>Set comparison unavailable.</p>
          : !sets.eligibleSessions ? <p>No eligible linked sessions.</p>
            : <>
              <p>{sets.eligibleSessions} of {sets.linkedSessions} linked sessions have eligible bilateral working sets.
                {' '}Unreported sets are unknown. This compares repetitions only.</p>
              <ul className="space-y-3">
                {sets.movements?.map((row, index) => <li key={index} className="break-words">
                  <strong>{row.scheduledDate} · {row.movementId.replaceAll('_', ' ')}</strong>
                  <p>Planned {row.plannedSets} sets of {row.plannedRepsPerSet.min}
                    {row.plannedRepsPerSet.max === row.plannedRepsPerSet.min ? '' : '–' + row.plannedRepsPerSet.max} reps.</p>
                  <p>{row.performedSets} reported performed, {row.recordedReps} recorded reps,
                    {' '}{row.setsWithinRepRange} sets in range.</p>
                  <p>{row.unreportedSets} unreported, {row.unknownReps} missing rep counts, {row.explicitlySkipped} skipped.</p>
                </li>)}
              </ul>
            </>}
      </section>
      <section aria-labelledby="exposure-heading" className="space-y-2">
        <h2 id="exposure-heading" className="text-xl font-semibold">Recorded resistance work</h2>
        {resistanceExposure.status === 'no_records' ? <p>No workouts logged in this window.</p> : null}
        {resistanceExposure.status === 'no_qualifying_records' ? <p>No qualifying resistance work was recorded.</p> : null}
        {resistanceExposure.status === 'unavailable' ? <p>Workout records unavailable.</p> : null}
        {resistanceExposure.status === 'partial' ? <p>Workout evidence is incomplete.</p> : null}
        {counted && <p>{counted.physicalSets} sets, {counted.setsWithUnknownRepetitions === counted.physicalSets
          ? 'reps unknown' : `${counted.recordedRepetitions} recorded reps`}. Each set can appear under several muscles.</p>}
        {coverage.notCounted.map(({ date, status, reason }) =>
          <p key={date + reason}>{date} · {status}. {reason}</p>)}
        {coverage.partialWeeks.map(week =>
          <p key={week.observedStartsOn}>Partial week · {week.observedStartsOn} through {week.observedEndsOn}</p>)}
        {loggedMuscles.length > 0 && <table className="w-full text-left">
          <thead><tr><th scope="col">Muscle</th><th scope="col">Sets</th><th scope="col">Recorded reps</th></tr></thead>
          <tbody>{loggedMuscles.map(muscle => <tr key={muscle.muscle} className="border-t">
            <th scope="row" className="py-2 font-medium">{muscle.muscle}</th>
            <td>{muscle.physicalSets}</td>
            <td>{muscle.setsWithUnknownRepetitions === muscle.physicalSets ? 'Unknown'
              : muscle.setsWithUnknownRepetitions ? `${muscle.recordedRepetitions} recorded, ${muscle.setsWithUnknownRepetitions} sets unknown`
                : muscle.recordedRepetitions}</td>
          </tr>)}</tbody>
        </table>}
      </section>
      <section aria-labelledby="outcome-heading" className="space-y-2">
        {goalOutcomes.status === 'assessed' ? <>
          <h2 id="outcome-heading" className="text-xl font-semibold">Goal progress</h2>
          <p>{goalOutcomes.metric} ({goalOutcomes.method})</p>
          <p>{goalOutcomes.baseline.date}: {goalOutcomes.baseline.value} {goalOutcomes.unit}
            {' to '}{goalOutcomes.followUp.date}: {goalOutcomes.followUp.value} {goalOutcomes.unit}</p>
          <p>{goalOutcomes.delta === 0 ? 'Unchanged' : goalOutcomes.improvement ? 'Improved' : 'Declined'}</p>
        </> : <>
          <h2 id="outcome-heading" className="text-xl font-semibold">Goal progress unavailable</h2>
          <p>{goalOutcomes.reason === 'no_linked_baseline' ? 'No measured baseline is linked in the verified schedule.'
            : goalOutcomes.reason === 'goal_binding_unavailable' ? 'The schedule cannot establish a goal measurement.'
              : 'This review has not verified comparable observations.'}</p>
        </>}
        <p>{interpretations.outcomes}</p>
      </section>
    </>
  )
}
