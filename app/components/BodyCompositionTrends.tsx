'use client'

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import {
  summarizeCalories,
  summarizeComposition,
  type BodyCompositionEntry,
  type BodyCompositionHistory,
  type NutritionDay,
} from '@/app/lib/body-composition/trends'
import type { WhoopCycleEnergy } from '@/app/lib/whoop/cycle-energy'
import { getLocalDate } from '@/app/lib/timezone-utils'

const endpoint = '/api/body-composition'
const ownerHeader = 'X-Expected-User-Id'
const poundsPerKg = 2.2046226218
const fieldClass = 'min-h-11 w-full min-w-0 rounded-xl border border-gray-300 bg-white px-3 text-base text-gray-900 focus:border-[var(--accent-line)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-line)] dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100'
const subdued = 'text-gray-600 dark:text-gray-400'
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
const signedNumber = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2, signDisplay: 'exceptZero' })
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
const fullDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

function displayDate(date: string, formatter = shortDate) {
  return formatter.format(new Date(date + 'T12:00:00Z'))
}

function calorieLabel(day: NutritionDay | undefined) {
  if (!day || day.status === 'unavailable') return 'Calories unavailable'
  if (day.status === 'no_records') return 'No meals logged'
  if (day.status === 'partial') return day.calories === null ? 'Partial calorie log' : number.format(day.calories) + ' kcal subtotal'
  return day.calories === null ? 'Calories unavailable' : number.format(day.calories) + ' kcal'
}

function MetricPlot({ title, values, dates, unit, target }: {
  title: string
  values: (number | null)[]
  dates: string[]
  unit: string
  target?: number
}) {
  const samples = values.filter((value): value is number => value !== null)
  const minimum = target === undefined ? Math.min(...samples) : 0
  const maximum = Math.max(...samples, target ?? -Infinity)
  const span = maximum - minimum
  const height = (value: number) => span > 0 ? 8 + 84 * (value - minimum) / span : 50
  const label = (value: number) => number.format(value) + ' ' + unit

  return (
    <figure className="app-panel min-w-0 space-y-3 p-4">
      <figcaption className="font-semibold">{title}</figcaption>
      {samples.length === 0 ? <p className={subdued}>No data in this period</p> : <>
        <p className={subdued}>{minimum === maximum ? label(maximum) : label(minimum) + ' to ' + label(maximum)}</p>
        <div aria-hidden="true" className="relative mx-1 h-20 border-y border-gray-200 dark:border-gray-700">
          {target !== undefined && <span className="absolute inset-x-0 border-t border-dashed border-gray-600 dark:border-gray-400" style={{ bottom: height(target) + '%' }} />}
          {values.map((value, index) => value !== null && (
            <span
              key={dates[index]}
              className="absolute h-[7px] w-[7px] -translate-x-1/2 translate-y-1/2 rounded-full bg-[var(--action)]"
              style={{ left: ((index + 0.5) / dates.length * 100) + '%', bottom: height(value) + '%' }}
            />
          ))}
        </div>
        <p className={'flex justify-between gap-2 ' + subdued}>
          <span>{displayDate(dates[0])}</span>
          <span>{displayDate(dates[dates.length - 1])}</span>
        </p>
      </>}
    </figure>
  )
}

type Draft = {
  id?: string
  original?: BodyCompositionEntry
  measuredOn: string
  weight: string
  bodyFat: string
}

type HistoryState = { status: 'loading' | 'failed' } | { status: 'ready'; history: BodyCompositionHistory }

function emptyDraft(): Draft {
  return { measuredOn: getLocalDate(), weight: '', bodyFat: '' }
}

function weightInput(weightKg: number, factor: number) {
  return String(Number((weightKg * factor).toFixed(3)))
}

function readPendingId(key: string) {
  try {
    return sessionStorage.getItem(key)
  } catch {
    return null
  }
}

function rememberPendingId(key: string, id: string) {
  try {
    sessionStorage.setItem(key, id)
  } catch {
    // The open form still keeps the request ID when browser storage is unavailable.
  }
}

function clearPendingId(key: string, id: string) {
  try {
    if (sessionStorage.getItem(key) === id) sessionStorage.removeItem(key)
  } catch {
    // Some browser configurations deny storage access.
  }
}

async function readReceipt(response: Response, id: string): Promise<BodyCompositionEntry | null> {
  const body: { entry?: BodyCompositionEntry } | null = await response.json().catch(() => null)
  const entry = body?.entry
  if (!entry || entry.id !== id || !/^\d{4}-\d{2}-\d{2}$/.test(entry.measuredOn)
    || !Number.isFinite(entry.weightKg) || (entry.bodyFatPercent !== null && !Number.isFinite(entry.bodyFatPercent))
    || typeof entry.createdAt !== 'string' || !Number.isFinite(Date.parse(entry.createdAt))) return null
  return entry
}

export default function BodyCompositionTrends({ ownerId, units, openNew }: {
  ownerId: string
  units: 'imperial' | 'metric'
  openNew: boolean
}) {
  const factor = units === 'imperial' ? poundsPerKg : 1
  const unit = units === 'imperial' ? 'lb' : 'kg'
  const today = getLocalDate()
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const pendingKey = 'socius:pending-weigh-in:' + ownerId
  const [periodEnd, setPeriodEnd] = useState(today)
  const [period, setPeriod] = useState('30')
  const [draft, setDraft] = useState<Draft | null>(() => openNew ? emptyDraft() : null)
  const [state, setState] = useState<HistoryState>({ status: 'loading' })
  const [reloadKey, setReloadKey] = useState(0)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [formError, setFormError] = useState('')
  const submitting = useRef(false)
  const mounted = useRef(false)
  const editor = useRef<HTMLFormElement>(null)
  const editorOpen = draft !== null
  const history = state.status === 'ready' ? state.history : null

  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    if (editorOpen) editor.current?.scrollIntoView({ block: 'nearest' })
  }, [editorOpen])

  useEffect(() => {
    const controller = new AbortController()
    const query = new URLSearchParams({ days: period, endDate: periodEnd, timezone })
    setState({ status: 'loading' })
    void (async () => {
      try {
        const response = await fetch(endpoint + '?' + query, {
          signal: controller.signal, cache: 'no-store', headers: { [ownerHeader]: ownerId },
        })
        if (!response.ok) throw new Error('Load failed')
        const result: BodyCompositionHistory = await response.json()
        if (!Array.isArray(result.entries) || !Array.isArray(result.days) || !result.target) throw new Error('Invalid result')
        if (!controller.signal.aborted) setState({ status: 'ready', history: result })
      } catch {
        if (!controller.signal.aborted) setState({ status: 'failed' })
      }
    })()
    return () => controller.abort()
  }, [period, periodEnd, timezone, ownerId, reloadKey])

  function openDraft(entry?: BodyCompositionEntry) {
    setFormError('')
    setMessage('')
    setDraft(entry ? {
      id: entry.id,
      original: entry,
      measuredOn: entry.measuredOn,
      weight: weightInput(entry.weightKg, factor),
      bodyFat: entry.bodyFatPercent === null ? '' : String(entry.bodyFatPercent),
    } : emptyDraft())
  }

  function updateDraft(field: 'measuredOn' | 'weight' | 'bodyFat', value: string) {
    setDraft(current => current && ({ ...current, [field]: value }))
    setFormError('')
  }

  function refreshPeriod(measuredOn: string) {
    const start = new Date(periodEnd + 'T12:00:00Z')
    start.setUTCDate(start.getUTCDate() - Number(period) + 1)
    if (measuredOn > periodEnd || measuredOn < start.toISOString().slice(0, 10)) setPeriodEnd(measuredOn)
    setReloadKey(key => key + 1)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft || submitting.current) return
    const { original, measuredOn, bodyFat, weight } = draft
    const weightKg = original && weight === weightInput(original.weightKg, factor)
      ? original.weightKg
      : Number(weight) / factor
    const bodyFatPercent = bodyFat === '' ? null : Number(bodyFat)
    if ((bodyFatPercent === null && original?.bodyFatPercent !== null) || !measuredOn || measuredOn > today || !weight || !Number.isFinite(weightKg)
      || weightKg < 20 || weightKg > 500 || (bodyFatPercent !== null && (!Number.isFinite(bodyFatPercent) || bodyFatPercent <= 0 || bodyFatPercent >= 100))) {
      setFormError('Check the weigh-in date, weight, and body-fat percentage.')
      return
    }

    submitting.current = true
    setSaving(true)
    setFormError('')
    try {
      const id = draft.id ?? readPendingId(pendingKey) ?? crypto.randomUUID()
      if (!original) rememberPendingId(pendingKey, id)
      setDraft({ ...draft, id })
      const expected = original && {
        measuredOn: original.measuredOn,
        weightKg: original.weightKg,
        bodyFatPercent: original.bodyFatPercent,
      }
      const response = await fetch(endpoint, {
        method: original ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json', [ownerHeader]: ownerId },
        body: JSON.stringify({ id, measuredOn, weightKg, weightUnit: unit, bodyFatPercent, timezone, expected }),
      })
      const entry = await readReceipt(response, id)
      // If the form has closed with the view, keep the ID for the next attempt.
      if (!mounted.current) return
      if (!response.ok) {
        if (response.status === 409 && entry) {
          if (!original) clearPendingId(pendingKey, id)
          refreshPeriod(entry.measuredOn)
          openDraft(entry)
          setFormError(original
            ? 'This weigh-in changed since you opened it. Review the saved values before editing again.'
            : 'An earlier attempt saved this weigh-in. Review the saved values before editing or logging another.')
        } else if (response.status === 401 || response.status === 409) {
          setFormError('Your signed-in account changed. Reopen Nutrition before saving this weigh-in.')
        } else if (response.status === 400) {
          setFormError('Check the weigh-in date and measurements, then try again.')
        } else {
          setFormError('Could not save your weigh-in. Your entries are still here. Try again.')
        }
        return
      }

      if (!entry || entry.measuredOn !== measuredOn || entry.weightKg !== Math.round(weightKg * 1000) / 1000
        || entry.bodyFatPercent !== (bodyFatPercent === null ? null : Math.round(bodyFatPercent * 100) / 100)) {
        setFormError('Could not confirm the save. Try again with the same values.')
        return
      }
      if (!original) clearPendingId(pendingKey, id)
      refreshPeriod(entry.measuredOn)
      setDraft(null)
      setMessage(original ? 'Weigh-in updated.' : 'Weigh-in saved.')
    } catch {
      if (mounted.current) setFormError('Could not confirm the save. Try again with the same values.')
    } finally {
      submitting.current = false
      if (mounted.current) setSaving(false)
    }
  }

  return (
    <section aria-labelledby="composition-trends-heading" className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="composition-trends-heading" className="text-xl font-semibold">Body composition and nutrition</h2>
        {!draft && <button type="button" className="app-primary" onClick={() => openDraft()}>Log weigh-in</button>}
      </header>

      {draft && (
        <form ref={editor} aria-label={draft.original ? 'Edit weigh-in' : 'New weigh-in'} className="app-panel space-y-4 p-4" onSubmit={save}>
          <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-3">
            <legend className="mb-3 font-semibold">{draft.original ? 'Edit weigh-in' : 'New weigh-in'}</legend>
            <label className="min-w-0 space-y-1">
              <span>Weigh-in date</span>
              <input className={fieldClass} type="date" required max={today} value={draft.measuredOn} onChange={event => updateDraft('measuredOn', event.target.value)} />
            </label>
            <label className="min-w-0 space-y-1">
              <span>Weight ({unit})</span>
              <input className={fieldClass} type="number" inputMode="decimal" step="any" required value={draft.weight} onChange={event => updateDraft('weight', event.target.value)} />
            </label>
            <label className="min-w-0 space-y-1">
              <span>Body fat (%)</span>
              <input className={fieldClass} type="number" inputMode="decimal" step="any" required={draft.original?.bodyFatPercent !== null} min={0} max={100} value={draft.bodyFat} onChange={event => updateDraft('bodyFat', event.target.value)} />
            </label>
          </fieldset>
          {formError && <p role="alert" className="app-notice app-notice-error">{formError}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={saving} className="app-primary">{saving ? 'Savingâ€¦' : draft.original ? 'Save changes' : 'Save weigh-in'}</button>
            <button type="button" disabled={saving} className="app-secondary" onClick={() => { setDraft(null); setReloadKey(key => key + 1) }}>Cancel</button>
          </div>
        </form>
      )}
      {message && <p role="status" className="app-notice app-notice-success">{message}</p>}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="min-w-0 space-y-1">
          <label htmlFor="nutrition-trend-period">Trend period</label>
          <select id="nutrition-trend-period" className={fieldClass} value={period} onChange={event => setPeriod(event.target.value)}>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
          </select>
        </div>
        <div className="min-w-0 space-y-1">
          <label htmlFor="nutrition-trend-end">Period end</label>
          <input id="nutrition-trend-end" className={fieldClass} type="date" max={today} value={periodEnd} onChange={event => {
            if (event.target.value && event.target.value <= today) setPeriodEnd(event.target.value)
          }} />
        </div>
      </div>

      {state.status === 'loading' && <p role="status" className={subdued}>Loading trendsâ€¦</p>}
      {state.status === 'failed' && (
        <div role="alert" className="app-notice app-notice-error">
          <p>Trends are unavailable.</p>
          <button type="button" className="app-secondary mt-2" onClick={() => setReloadKey(key => key + 1)}>Retry trends</button>
        </div>
      )}
      {history && <TrendResults history={history} today={today} factor={factor} unit={unit} edit={editorOpen ? undefined : openDraft} />}
    </section>
  )
}

const cycleDate = new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
})
const wholeCalories = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })

function CycleEnergy({ energy }: { energy: WhoopCycleEnergy }) {
  return (
    <section className="app-panel min-w-0 space-y-3 p-4" aria-labelledby="whoop-energy-heading">
      <h3 id="whoop-energy-heading" className="text-lg font-semibold">WHOOP estimated calories burned</h3>
      {energy.status === 'unavailable' && <p className={subdued}>WHOOP cycle energy is unavailable.</p>}
      {energy.status === 'no_records' && <p className={subdued}>No WHOOP cycles with saved timing in this period.</p>}
      {energy.status === 'partial' && <p className={subdued}>Some WHOOP cycle data is unavailable.</p>}
      {energy.observedCycles !== null && energy.observedCycles > 0 && (
        <p>{energy.scoredClosedCycles} of {energy.observedCycles} saved cycles with timing have a completed estimate in this period.</p>
      )}
      <p className={subdued}>WHOOP cycles can span calendar days. Wear coverage and full food intake are unknown.</p>
      {energy.cycles.length > 0 && (
        <ul className="divide-y divide-gray-200 dark:divide-gray-700">
          {[...energy.cycles].reverse().map(cycle => (
            <li key={cycle.cycleId} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
              <span className={subdued}>
                <time dateTime={cycle.startAt}>{cycleDate.format(new Date(cycle.startAt))}</time>
                {cycle.endAt ? <> to <time dateTime={cycle.endAt}>{cycleDate.format(new Date(cycle.endAt))}</time></> : (
                  <> · Open at last update <time dateTime={cycle.providerUpdatedAt}>{cycleDate.format(new Date(cycle.providerUpdatedAt))}</time></>
                )}
              </span>
              <span className="font-semibold">
                {cycle.estimatedKcal !== null
                  ? wholeCalories.format(cycle.estimatedKcal) + ' kcal' + (cycle.status === 'open_at_update' ? ' so far' : '')
                  : cycle.status === 'outside_period' ? 'Extends beyond period' : 'Estimate unavailable'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function TrendResults({ history, today, factor, unit, edit }: {
  history: BodyCompositionHistory
  today: string
  factor: number
  unit: string
  edit?: (entry: BodyCompositionEntry) => void
}) {
  const { entries, days, target } = history
  const composition = history.composition ?? summarizeComposition(entries)
  const calories = summarizeCalories(days, target, today)
  const dates = days.map(day => day.date)
  const nutritionByDate = new Map(days.map(day => [day.date, day]))
  const latestByDate = new Map<string, BodyCompositionEntry>()
  for (const entry of entries) {
    if (!latestByDate.has(entry.measuredOn)) latestByDate.set(entry.measuredOn, entry)
  }
  const dailyMeasurements = dates.map(date => latestByDate.get(date))

  return (
    <>
      <dl className="app-panel grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <dt>Current daily calorie target</dt>
          <dd className="font-semibold">{target.status === 'available' ? number.format(target.calories) + ' kcal' : target.status === 'not_configured' ? 'No saved target' : 'Unavailable'}</dd>
        </div>
        <div>
          <dt>Average logged calories</dt>
          <dd className="font-semibold">{calories.averageLoggedCalories === null ? 'â€”' : number.format(calories.averageLoggedCalories) + ' kcal'}</dd>
        </div>
        <div>
          <dt>Logged calorie days</dt>
          <dd className="font-semibold">{calories.loggedDays} of {calories.elapsedDays}</dd>
        </div>
        {calories.averageTargetDelta !== null && (
          <div>
            <dt>Average difference from current target</dt>
            <dd className="font-semibold">{signedNumber.format(calories.averageTargetDelta)} kcal</dd>
          </div>
        )}
        {calories.withinTargetDays !== null && (
          <div>
            <dt>Logged days within current target{target.status === 'available' && ' (Â±' + number.format(target.tolerancePct) + '%)'}</dt>
            <dd className="font-semibold">{calories.withinTargetDays} of {calories.loggedDays}</dd>
          </div>
        )}
        <p className={'sm:col-span-full ' + subdued}>Calorie comparisons use completed days with usable logs and the current target. Historical targets could not be verified. Today is shown as logged so far. Logs may cover only part of a day.</p>
      </dl>

      <div className="grid gap-3 lg:grid-cols-3">
        <MetricPlot title="Weight" dates={dates} values={dailyMeasurements.map(entry => entry ? entry.weightKg * factor : null)} unit={unit} />
        <MetricPlot title="Body fat" dates={dates} values={dailyMeasurements.map(entry => entry?.bodyFatPercent ?? null)} unit="%" />
        <MetricPlot title="Logged calories" dates={dates} values={days.map(day => day.status === 'logged' ? day.calories : null)} unit="kcal"
          target={target.status === 'available' ? target.calories : undefined} />
      </div>

      {history.whoopEnergy && <CycleEnergy energy={history.whoopEnergy} />}

      <section className="app-panel space-y-3 p-4" aria-labelledby="weigh-in-history-heading">
        <h3 id="weigh-in-history-heading" className="text-lg font-semibold">Weigh-in history</h3>
        {composition.weightChangeKg !== null && (
          <p className={subdued}>Across {composition.measuredDays} weigh-in days: {signedNumber.format(composition.weightChangeKg * factor)} {unit}{composition.bodyFatChangePoints !== null && (' and ' + signedNumber.format(composition.bodyFatChangePoints) + ' body-fat percentage points')}.</p>
        )}
        {entries.length === 0 ? <p className={subdued}>{history.coverage?.composition.status === 'unavailable'
          ? 'Saved weigh-ins are unavailable.' : 'No weigh-ins in this period.'}</p> : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {entries.map(entry => (
              <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="space-y-1">
                  <p><strong><time dateTime={entry.measuredOn}>{displayDate(entry.measuredOn, fullDate)}</time></strong></p>
                  <p>{number.format(entry.weightKg * factor)} {unit} Â· {entry.bodyFatPercent === null ? 'Body fat unknown' : number.format(entry.bodyFatPercent) + '% body fat'}</p>
                  <p className={subdued}>{calorieLabel(nutritionByDate.get(entry.measuredOn))}{entry.measuredOn === today && nutritionByDate.get(today)?.status === 'logged' ? ' so far' : ''}</p>
                </div>
                <button type="button" disabled={!edit} className="app-secondary" onClick={() => edit?.(entry)}>Edit</button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <details className="app-panel group p-4">
        <summary className="flex min-h-11 cursor-pointer items-center justify-between font-semibold">
          <span>Daily calorie log</span><span aria-hidden="true" className="group-open:rotate-180">âŒ„</span>
        </summary>
        <table className="mt-2 w-full text-left">
          <thead><tr><th scope="col" className="py-2 pr-3">Date</th><th scope="col" className="py-2">Logged calories</th></tr></thead>
          <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
            {days.slice().reverse().map(day => (
              <tr key={day.date}>
                <th scope="row" className="py-2 pr-3 font-normal">{displayDate(day.date)}</th>
                <td className="py-2">{calorieLabel(day)}{day.date === today && day.status === 'logged' ? ' so far' : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  )
}
