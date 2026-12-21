// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sociusTodayHtml } from '@/app/lib/coach/today-app-ui'

const month = '2026-12'
const date = '2026-12-20'
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
const review = {
  schemaVersion: 1,
  window: { month, timezone, observedThroughDate: date },
  adherence: { status: 'available',
    followThrough: { linkedCompletions: 2, sessionsDueForReview: 3, recordedCompletionRatio: 2 / 3 },
    totals: { openToday: 1, noLinkedRecord: 1 },
    reviewedSets: { status: 'partial', movements: [{
      scheduledDate: date, movementId: 'barbell_bench_press', plannedSets: 3, plannedRepsPerSet: { min: 3, max: 5 },
      performedSets: 2, setsWithinRepRange: 1, unreportedSets: 1, unknownReps: 1, explicitlySkipped: 0,
    }] },
  },
  resistanceExposure: { status: 'partial',
    counted: { physicalSets: 5, recordedRepetitions: 25, setsWithUnknownRepetitions: 0, setsWithUnknownEffort: 5 },
    coverage: {
      notCounted: [
        { date: '2026-12-14', reason: 'Imported quantities need review. <img src=x>' },
        { date: '2026-12-18', reason: 'Set count is missing.' },
      ],
      partialWeeks: [{ observedStartsOn: '2026-12-14', observedEndsOn: date }],
    },
  },
  goalOutcomes: { status: 'not_assessed', improvement: null, reason: 'no_linked_baseline' },
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function openProgress(initial: unknown, failedRecords = false) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 20, 12))
  const frame = document.createElement('iframe')
  document.body.append(frame)
  const child = frame.contentWindow!
  Object.defineProperty(child, 'Date', { value: Date })
  const widget = child.document
  const get = (id: string) => widget.getElementById(id)!
  const monthlyReads: unknown[] = []
  let next = initial
  vi.spyOn(child.parent, 'postMessage').mockImplementation((request: {
    id?: number; method: string; params?: { name?: string; arguments?: unknown }
  }) => {
    if (request.id === undefined) return
    let result: unknown = {}
    switch (request.params?.name) {
      case 'open_socius_today':
        result = { _meta: { activityEnabled: true,
          today: { date, sessions: [], recentWork: [], schedule: { status: 'none' }, recovery: { status: 'unavailable' } } } }
        break
      case 'show_socius_activity':
        result = { _meta: { activity: { date, timezone, workouts: { status: 'no_records', entries: [] } } } }
        break
      case 'read_socius_training_progress':
        result = failedRecords ? { isError: true } : { _meta: { progress: { timezone, workouts: null,
          records: { monthCount: 1, entries: [{ exercise: 'Bench', type: '3RM', value: '155 lb', date }] } } } }
        break
      case 'get_monthly_training_review':
        monthlyReads.push(request.params.arguments)
        result = next ? { structuredContent: { review: next } } : { isError: true }
        break
    }
    child.dispatchEvent(new MessageEvent('message', {
      source: child.parent, data: { jsonrpc: '2.0', id: request.id, result },
    }))
  })
  widget.open()
  widget.write(sociusTodayHtml)
  widget.close()
  await vi.waitFor(() => expect(get('show-activity').hidden).toBe(false))
  get('show-activity').click()
  expect(monthlyReads).toEqual([])
  get('training-progress').querySelector('summary')!.click()
  await vi.waitFor(() => expect(monthlyReads).toEqual([{ month, timezone }]))
  return { get, monthlyReads, refresh(value: unknown) { next = value; get('training-progress-refresh').click() } }
}

describe('current-month plan vs. actual in Training progress', () => {
  it('shows daily decisions and execution separately from weekly follow-through', async () => {
    const ratio = { denominator: 3, count: 1, rate: 1/3 }
    const { get } = await openProgress({ ...review, dailyProgramming: {
      presentedDays: 3, decisions: { acceptedAsWritten: ratio, acceptedWithChanges: ratio, noDecision: ratio },
      linkedCompletion: { denominator: 2, count: 1, rate: 0.5 },
      days: [{ date, versions: [{ changes: [{ before: { activity: 'Press', dose: '3 x 5', rest: '60s' },
        after: { activity: 'Bench', dose: '3 x 4', rest: '90s' } }] }], execution: { work: [
        { planned: { activity: 'Bench' }, status: 'modified', changes: [{ field: 'sets', before: 3, after: 2 }] },
        { planned: { activity: 'Run' }, status: 'unreported' },
      ] } }],
    } })
    expect(get('progress-decisions').textContent).toContain('No decision 1/3 (33%)')
    expect(get('progress-linked').textContent).toContain('1/2 (50%)')
    get('progress-review-toggle').click()
    for (const part of ['Draft edit · Press', '→ Bench', 'sets 3 → 2', 'Run · unreported']) {
      expect(get('progress-review-details').textContent).toContain(part)
    }
  })

  it('reads lazily and keeps verified links, logged totals, movement gaps and goal comparisons separate', async () => {
    const { get } = await openProgress(review)
    expect(get('progress-review-status').textContent).toContain('partial weeks')
    expect(get('progress-adherence').textContent).toBe('2 of 3 due sessions linked')
    expect(get('progress-exposure').textContent).toBe('5 resistance sets · 25 recorded reps · partial')
    expect(get('progress-goal').textContent).toBe('No linked baseline')
    expect(get('progress-recent-records').textContent).toContain('155 lb')
    const details = get('progress-review-details')
    const toggle = get('progress-review-toggle')
    expect(details.hidden).toBe(true)
    toggle.click()
    expect(details.hidden).toBe(false)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(details.querySelector('img')).toBeNull()
    for (const phrase of ['Logged, not counted yet', 'Imported quantities need review', 'Set count is missing',
      'Partial week', 'Sets without individual effort ratings · 5', 'Open today · 1', 'No linked workout · 1',
      'barbell bench press', 'Planned 3 × 3–5 reps', 'Unreported sets · 1', 'Sets missing reps · 1', 'protocol, unit and method']) {
      expect(details.textContent).toContain(phrase)
    }
    toggle.click()
    expect(details.hidden).toBe(true)
  })

  it('keeps the review available without the records reader, an accepted plan or countable quantities', async () => {
    const { get } = await openProgress({ ...review, adherence: { status: 'no_accepted_plan' },
      resistanceExposure: { ...review.resistanceExposure, counted: null } }, true)
    expect(get('training-progress-content').hidden).toBe(true)
    expect(get('progress-review-content').hidden).toBe(false)
    expect(get('progress-adherence').textContent).toBe('No accepted plan · no adherence rate')
    expect(get('progress-exposure').textContent).toBe('Logged, not counted yet')
  })

  it('hides stale results on error and recovers missing counts without reporting zero reps', async () => {
    const { get, refresh } = await openProgress(review)
    for (const next of [null, { ...review, window: { ...review.window, month: '2026-11' } },
      { ...review, window: { ...review.window, timezone: 'other' } }]) {
      refresh(next)
      await vi.waitFor(() => expect(get('progress-review-status').textContent).toContain('Monthly review unavailable'))
      expect(get('progress-review-content').hidden).toBe(true)
      expect(get('training-progress-content').hidden).toBe(false)
    }
    refresh({ ...review, adherence: { status: 'partial' }, resistanceExposure: { ...review.resistanceExposure,
      counted: { physicalSets: 2, recordedRepetitions: 0, setsWithUnknownRepetitions: 2 } } })
    await vi.waitFor(() => expect(get('progress-review-content').hidden).toBe(false))
    expect(get('progress-adherence').textContent).toContain('Partial schedule')
    expect(get('progress-exposure').textContent).toContain('reps unknown')
  })
})
