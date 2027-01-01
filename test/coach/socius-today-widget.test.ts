// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sociusTodayHtml } from '../../app/lib/coach/today-app-ui'
import type { projectTodayRecovery } from '../../app/lib/coach/recovery-today-app'
import type { TodayWorkoutRecommendation } from '../../app/lib/coach/today-workout-recommendation'
import type { MacroTotals } from '../../app/lib/types/food-tracking'

const date = '2026-11-20'
const readAt = '2026-11-20T11:40:00.000Z'
const checkInRevision = '0c484fb3-0a2d-4481-aa32-cd06d83bc88f'
const retiredControls = ['ask', 'activity-ask', 'workout-log', 'chat-prompt', 'copy-prompt', 'meal-chat', 'nutrition-log',
  'previous-day', 'next-day', 'meal-chat-copy',
  'recommendation-result', 'recommendation-title', 'saved-guidance-title']

const lastWorkout = {
  status: 'available',
  date: '2026-11-19',
  timing: 'date_only',
  sessionRpe: 7,
  movements: [
    { name: 'Easy cycle', measurements: ['5 min'], phase: 'warmup' },
    { name: 'Front squat', measurements: ['1 set × 5 reps at 95 lb'], phase: 'warmup' },
    { name: 'Front squat', measurements: ['3 sets × 5 reps at 155 lb', '1 set × 3 reps at 175 lb', '1 set × 5 reps at 70 kg'] },
    { name: 'Wall sit', measurements: ['2 holds × 20 s', '1 hold × 30 s'] },
  ],
}
const recovery = { status: 'saved', recoveryScore: 79, sleepPerformance: 82, strainScore: 6 } as const
const initialRecommendation: TodayWorkoutRecommendation = {
  status: 'recommended', source: 'saved_recommendation', title: 'Keep today easy',
  reason: 'Your saved review calls for recovery.',
  sessions: [{ title: 'Aerobic session', focus: 'Easy pace', status: 'planned', details: ['Bike · 20 min'] }],
}

const usualCheckIn = { stress: 3, fatigue: 3, sleep: 3, soreness: 3, motivation: 3 }
const relativeCheckIn = { stress: 'lower', fatigue: 'higher', sleep: 'worse', soreness: 'usual', motivation: 'higher' }
const recoveryDraft = {
  date, title: 'Easy spin before the next strength day', objective: 'Stay fresh for strength work',
  dayType: 'recovery', checkInAdjustment: 'Shorten the ride after low sleep.',
  warmUp: [], mainWork: [{ activity: 'Bike', dose: '20 minutes', effort: 'Easy', rest: 'None' }],
  supportingWork: [], cooldown: [], scaleWhen: 'Cut the ride to 10 minutes if tired.',
  stopWhen: 'Stop if pain increases.', goal: 'Build strength', weekReview: 'Recent strength work was consistent.',
  rationale: 'Keep the main lift day fresh.', sourceDates: ['2026-11-19'], historyComplete: true,
}
type CheckIn = typeof usualCheckIn

interface HostRequest {
  id?: number
  method: string
  params?: Record<string, unknown>
}

interface NutritionWeek {
  startDate: string
  endDate: string
  days: number
  mealStatus: 'available' | 'no_records' | 'partial' | 'unavailable'
  loggedDays: number | null
  totals: MacroTotals | null
  targetStatus: 'available' | 'not_configured' | 'unavailable'
  targets: MacroTotals | null
}

const dailyNutritionTargets = { protein: 120, carbs: 250, fat: 75, calories: 2155 }
const nutritionWeek = {
  startDate: '2026-11-16', endDate: date, days: 5, mealStatus: 'available', loggedDays: 4,
  totals: { protein: 450, carbs: 1000, fat: 300, calories: 8500 },
  targetStatus: 'available', targets: { protein: 600, carbs: 1250, fat: 375, calories: 10775 },
} satisfies NutritionWeek

const trainingProgress = {
  workouts: { currentMonth: 'November 2026', monthToDate: 3, totalWorkouts: 12, strengthSessions: 8, metcons: 4, cardio: 5 },
  records: {
    monthCount: 1,
    entries: [{ exercise: '<img src=x> Front squat', type: 'Max weight', value: '185 lbs', date: '2026-11-18' }],
  },
}

function mountWidget(workoutRecommendation = initialRecommendation, browserClock = todayClock(), options: {
  dailyNotes?: { notes: string[]; more: boolean } | null
  schedule?: { status: string; programTitle?: string }
  upcomingWeek?: { title: string; effectiveFrom: string }
  currentWeek?: unknown
  savedCheckIn?: CheckIn
  savedRelativeCheckIn?: typeof relativeCheckIn
  oldServer?: boolean
  legacySchedule?: boolean
  checkInEnabled?: boolean
  lastWorkoutDate?: string
  nutritionTargets?: MacroTotals
  saveOutcome?: 'lost' | 'rejected'
  supportsDraft?: boolean
  supportsRecordsLink?: boolean
  draftSavingEnabled?: boolean
  savedDraft?: typeof recoveryDraft
  sessionDecision?: string
  sessionSaveKind?: string
  draftResponse?: 'reject' | 'error_result' | 'uncertain'
  hostContext?: Record<string, unknown>
  sessionEffort?: ReturnType<typeof projectTodayRecovery>['sessionEffort']
  workoutRecoveryKey?: string
  captureIntervals?: boolean
} = {}) {
  const iframe = document.createElement('iframe')
  document.body.append(iframe)
  const child = iframe.contentWindow!
  if (browserClock) Object.defineProperty(child, 'Date', { value: browserClock })
  const intervals = new Map<number, { callback: () => void; delay?: number }>()
  if (options.captureIntervals) {
    let intervalId = 0
    vi.spyOn(child, 'setInterval').mockImplementation((callback, delay) => {
      const id = ++intervalId
      if (typeof callback === 'function') intervals.set(id, { callback: () => callback(), delay })
      return id
    })
    vi.spyOn(child, 'clearInterval').mockImplementation(id => { if (id !== undefined) intervals.delete(id) })
  }
  const host = child.parent
  const widget = child.document
  const requests: HostRequest[] = []
  let mealCount = 0
  let weekToDate: NutritionWeek | undefined
  let progress: { workouts: typeof trainingProgress.workouts | null; records: {
    entries: typeof trainingProgress.records.entries | null; monthCount: number | null
  } } = trainingProgress
  const savedCheckIns = new Map<string, CheckIn>()
  if (options.savedCheckIn) savedCheckIns.set(date, options.savedCheckIn)
  let schedule = options.schedule ?? { status: 'planned', programTitle: 'Training block' }
  let nextReadError = false
  let todayDate = date
  let savedDraft = options.savedDraft
  let draftHeld = false
  let workoutRecoveryKey = options.workoutRecoveryKey
  let todayRecovery: Partial<ReturnType<typeof projectTodayRecovery>> = { ...recovery, sessionEffort: options.sessionEffort }
  let holdNextToday = false
  let respondToHeldToday: (() => void) | undefined
  vi.spyOn(host, 'postMessage').mockImplementation((request: HostRequest) => {
    requests.push(request)
    if (request.id === undefined) return
    let result: unknown
    let error: { code: number; message: string } | undefined
    if (request.method === 'ui/initialize') {
      result = {
        hostContext: options.hostContext,
        hostCapabilities: {
          ...(options.supportsDraft ? { message: { text: {} } } : {}),
          ...(options.supportsRecordsLink ? { openLinks: {} } : {}),
        },
      }
    } else if (request.method === 'ui/message') {
      if (options.draftResponse === 'reject') error = { code: -32000, message: 'Message sending denied' }
      else if (options.draftResponse === 'error_result') result = { isError: true }
      else result = options.draftResponse === 'uncertain' ? null : {}
    } else if (request.params?.name === 'save_socius_today_check_in') {
      const args = request.params.arguments as { date: string; checkIn: CheckIn }
      if (options.saveOutcome !== 'rejected') {
        savedCheckIns.set(args.date, args.checkIn)
        savedDraft = undefined
      }
      result = options.saveOutcome ? { isError: true } : { _meta: { savedCheckIn: { ...args, revision: checkInRevision } } }
    } else if (request.params?.name === 'open_socius_today') {
      const checkIn = savedCheckIns.get(todayDate)
      const draft = savedDraft?.date === todayDate ? savedDraft : undefined
      const session = options.draftSavingEnabled ? {
        sessionDraftStatus: draftHeld ? 'held' : checkIn && draft ? 'saved' : 'missing',
        sessionDraft: !draftHeld && checkIn ? draft : undefined,
        sessionDecision: options.sessionDecision,
        sessionSaveKind: options.sessionSaveKind,
      } : {}
      const legacy = todayDate === date && options.savedRelativeCheckIn
        ? { status: 'saved', checkIn: options.savedRelativeCheckIn } : { status: 'missing' }
      const assessment = checkIn ? { status: 'saved', scale: '1-to-5', checkIn, revision: checkInRevision }
        : legacy.status === 'saved' ? { ...legacy, scale: 'relative-to-usual' } : legacy
      if (nextReadError) {
        nextReadError = false
        result = { isError: true }
      } else if ((request.params.arguments as { whoopOnly?: boolean } | undefined)?.whoopOnly) {
        result = { _meta: { today: { date: todayDate, recovery: todayRecovery } } }
      } else {
        result = { _meta: {
          today: {
            date: todayDate, readAt, workoutRecommendation, sessions: workoutRecommendation.sessions,
            dailyNotes: options.dailyNotes,
            currentWeek: options.currentWeek,
            upcomingWeek: options.upcomingWeek,
            ...(options.legacySchedule ? { sessionStatus: workoutRecommendation.sessions.length ? 'scheduled' : 'none' } : { schedule }),
            recentWork: [], lastWorkout: { ...lastWorkout, date: options.lastWorkoutDate ?? lastWorkout.date },
            recovery: todayRecovery, workoutRecoveryKey,
            ...(options.oldServer ? { checkIn: legacy } : { assessment }),
            ...session,
          },
          sessionDraftSavingEnabled: options.draftSavingEnabled,
          activityEnabled: true,
          nutritionEnabled: true,
          checkInEnabled: options.checkInEnabled ?? true,
        } }
      }
    } else if (request.params?.name === 'show_socius_activity') {
      const selected = request.params.arguments as { date: string; timezone: string }
      const entries = selected.date === '2026-11-07'
        ? [{ label: 'Saved workout', revision: 2, details: ['Dumbbell row · 3 sets'] }]
        : selected.date === (options.lastWorkoutDate ?? lastWorkout.date)
          ? [{ label: 'Saved workout', revision: 1, details: ['Front squat · 3 sets'] }] : []
      result = { _meta: { activity: {
        ...selected, corrections: { meals: selected.date === '2026-11-18', workouts: false },
        workouts: { status: entries.length ? 'available' : 'no_records', entries },
        meals: { status: 'available', entries: [{ label: 'Logged lunch', revision: 1, details: ['Turkey sandwich'] }] },
      } } }
    } else if (request.method === 'ui/open-link') {
      result = {}
    } else if (request.params?.name === 'read_socius_training_progress') {
      const { timezone } = request.params.arguments as { timezone: string }
      result = { _meta: { progress: { timezone, ...progress } } }
    } else if (request.params?.name === 'read_socius_nutrition') {
      result = { _meta: { nutrition: {
        date: todayDate, readAt: todayDate === date ? readAt : `${todayDate}T11:40:00.000Z`, timezone: 'UTC', mealCount,
        mealStatus: mealCount ? 'available' : 'no_records', targetStatus: options.nutritionTargets ? 'available' : 'not_configured',
        totals: { protein: mealCount * 30, carbs: 0, fat: 0, calories: mealCount * 120 },
        ...(options.nutritionTargets ? { targets: options.nutritionTargets } : {}),
        ...(weekToDate ? { weekToDate } : {}),
      } } }
    }
    const respond = () => child.dispatchEvent(new MessageEvent('message', {
      source: host, data: { jsonrpc: '2.0', id: request.id, ...(error ? { error } : { result }) },
    }))
    if (holdNextToday && request.params?.name === 'open_socius_today') {
      holdNextToday = false
      respondToHeldToday = respond
    } else respond()
  })

  widget.open()
  widget.write(sociusTodayHtml)
  widget.close()

  return {
    widget,
    element: (id: string) => widget.getElementById(id)!,
    requests,
    intervals,
    updateHostContext: (params: Record<string, unknown>, source = host) => {
      child.dispatchEvent(new MessageEvent('message', {
        source, data: { jsonrpc: '2.0', method: 'ui/notifications/host-context-changed', params },
      }))
    },
    setMealCount: (count: number) => { mealCount = count },
    setNutritionWeek: (week?: NutritionWeek) => { weekToDate = week },
    setTrainingProgress: (value: typeof progress) => { progress = value },
    setTodayDate: (value: string) => { todayDate = value },
    setSavedCheckIn: (checkIn: CheckIn) => { savedCheckIns.set(todayDate, checkIn) },
    setDraft: (draft: typeof recoveryDraft) => { savedDraft = draft },
    holdDraft: () => { draftHeld = true },
    setRecovery: (values: Partial<ReturnType<typeof projectTodayRecovery>>) => { todayRecovery = { ...recovery, ...values } },
    setWorkoutRecoveryKey: (key: string | undefined) => { workoutRecoveryKey = key },
    holdNextToday: () => { holdNextToday = true },
    releaseHeldToday: () => { respondToHeldToday?.() },
    setSchedule: (value: typeof schedule) => { schedule = value },
    failNextRead: () => { nextReadError = true },
  }
}

function todayClock() {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 10, 20, 14))
  return Date
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('SociusFit dashboard', () => {
  it('opens Today with a saved workout effort and unverified workout time', async () => {
    const { element } = mountWidget(initialRecommendation, undefined, {
      sessionEffort: { status: 'timing_unverified', rpe: 7, workoutAt: null, recoveryScore: null, recoveryUpdatedAt: null },
    })

    await vi.waitFor(() => expect(element('today-content').hidden).toBe(false))
    expect(element('load-error').hidden).toBe(true)
    expect(element('workout-recovery').hidden).toBe(false)
    expect(element('workout-recovery-metrics').textContent).toContain('Session RPE7 / 10')
    expect(element('workout-recovery-note').textContent).toBe('No WHOOP recovery score verified for this workout.')
  })

  it('opens Today with a workout effort paired with verified pre-workout recovery', async () => {
    const workoutAt = '2026-11-19T15:30:00Z'
    const recoveryUpdatedAt = '2026-11-19T13:00:00Z'
    const { element } = mountWidget(initialRecommendation, undefined, {
      sessionEffort: { status: 'paired', rpe: 8, workoutAt, recoveryScore: 72, recoveryUpdatedAt },
    })

    await vi.waitFor(() => expect(element('today-content').hidden).toBe(false))
    expect(element('load-error').hidden).toBe(true)
    const metrics = element('workout-recovery-metrics')
    expect(metrics.textContent).toContain('WHOOP recovery updated before workout72%')
    expect(metrics.textContent).toContain('Session RPE8 / 10')
    expect(Array.from(metrics.querySelectorAll('time'), time => time.dateTime)).toEqual([recoveryUpdatedAt, workoutAt])
  })

  it('applies the host safe area and keeps it across unrelated context changes', async () => {
    const { element, widget, updateHostContext } = mountWidget(initialRecommendation, undefined, {
      hostContext: { theme: 'dark', platform: 'mobile', safeAreaInsets: { top: 30, bottom: 150 } },
    })
    await vi.waitFor(() => expect(element('today-content').hidden).toBe(false))
    const { dataset, style } = widget.documentElement
    expect(dataset.hostPlatform).toBe('mobile')
    expect(style.getPropertyValue('--host-safe-top')).toBe('30px')
    expect(style.getPropertyValue('--host-safe-bottom')).toBe('150px')

    updateHostContext({ theme: 'light' })
    expect(dataset.theme).toBe('light')
    expect(style.getPropertyValue('--host-safe-bottom')).toBe('150px')

    updateHostContext({ safeAreaInsets: { bottom: 0, top: -1, left: '20px' } })
    expect(style.getPropertyValue('--host-safe-bottom')).toBe('0px')
    expect(style.getPropertyValue('--host-safe-top')).toBe('30px')
    expect(style.getPropertyValue('--host-safe-left')).toBe('')

    updateHostContext({ safeAreaInsets: { bottom: 180 } }, widget.defaultView!)
    expect(style.getPropertyValue('--host-safe-bottom')).toBe('0px')
  })

  it('shows wellness notes as inert text independently of the check-in', async () => {
    const note = '<img src=x> Tired today'
    const { element } = mountWidget(initialRecommendation, undefined, { dailyNotes: { notes: [note], more: false } })
    await vi.waitFor(() => expect(element('daily-notes').hidden).toBe(false))
    expect(element('daily-note-list').textContent).toBe(note)
    expect(element('daily-note-list').querySelector('img')).toBeNull()
  })

  it('leads with the accepted session, opens the morning check-in and keeps the saved details collapsed', async () => {
    const { element, widget, requests } = mountWidget()
    await vi.waitFor(() => expect(element('today-content').hidden).toBe(false))
    const cards = Array.from(element('today-content').querySelectorAll(':scope > .socius-card'))
    expect(cards.map(card => card.id)).toEqual(['schedule-card', 'current-week', 'training-session', 'whoop-panel', 'last-workout'])
    expect(element('current-week').hidden).toBe(true)
    expect(element('schedule-title').textContent).toBe('Aerobic session')
    expect(element('schedule-program').textContent).toBe('Training block')
    expect(element('schedule-next').textContent).toMatch(/chat/)
    expect(element('check-in-form').querySelectorAll('select[required]')).toHaveLength(5)
    expect(widget.body.innerHTML).not.toMatch(/getUserMedia|SpeechRecognition/)
    expect(requests.filter(request => request.method === 'tools/call').map(request => request.params?.name)).toEqual(['open_socius_today'])
    expect(element('recovery-percent').textContent).toBe('79%')
    expect((element('check-in-panel') as HTMLDetailsElement).open).toBe(true)
    expect((element('check-in-stress') as HTMLSelectElement).value).toBe('')
    expect(element('training-session').hidden).toBe(true)
    const acceptedPlan = element('accepted-plan-details') as HTMLDetailsElement
    expect(acceptedPlan.open).toBe(false)
    expect(acceptedPlan.textContent).toContain('Bike · 20 min')
    expect(element('saved-review').hidden).toBe(true)
    expect(acceptedPlan.querySelector('summary')?.textContent).toBe('Session details')
    expect(acceptedPlan.textContent).not.toContain('Keep today easy')

    const workout = element('last-workout') as HTMLDetailsElement
    const summary = workout.querySelector<HTMLElement>(':scope > summary')!
    expect(summary.textContent).toContain('Last workout logged')
    expect(summary.contains(element('recent'))).toBe(false)
    expect(workout.open).toBe(false)
    summary.click()
    expect(workout.open).toBe(true)
    expect(element('workout-rpe').textContent).toContain('7 / 10')
    const displayedMovements = (id: string) => Array.from(element(id).children, movement => ({
      heading: movement.querySelector('h4')?.textContent,
      doses: Array.from(movement.querySelectorAll('.metrics > li'), dose => dose.textContent),
    }))
    expect(displayedMovements('recent-warmup')).toEqual([
      { heading: 'Easy cycle', doses: ['5 min'] },
      { heading: 'Front squat', doses: ['1 set × 5 reps at 95 lb'] },
    ])
    expect(displayedMovements('recent')).toEqual([
      { heading: 'Front squat', doses: ['3 sets × 5 reps at 155 lb', '1 set × 3 reps at 175 lb', '1 set × 5 reps at 70 kg'] },
      { heading: 'Wall sit', doses: ['2 holds × 20 s', '1 hold × 30 s'] },
    ])
    summary.click()
    expect(workout.open).toBe(false)
  })

  function choose(element: (id: string) => HTMLElement, answers: Partial<CheckIn>) {
    for (const [name, value] of Object.entries(answers)) {
      const select = element('check-in-' + name) as HTMLSelectElement
      select.value = String(value)
      select.dispatchEvent(new Event('change', { bubbles: true }))
    }
  }

  it('preserves unfinished input, verifies a save, and allows a correction without sending chat', async () => {
    const { element, requests } = mountWidget(initialRecommendation, todayClock(), {
      supportsDraft: true, draftSavingEnabled: true,
    })
    await vi.waitFor(() => expect(element('today-content').hidden).toBe(false))
    const submit = element('check-in-submit') as HTMLButtonElement
    choose(element, { stress: 5 })
    expect(submit.disabled).toBe(true)
    element('today-refresh').click()
    await vi.waitFor(() => expect(element('today-refresh-status').textContent).toBe('Today refreshed.'))
    expect((element('check-in-stress') as HTMLSelectElement).selectedOptions[0].textContent).toBe('5 · Very low')
    choose(element, { sleep: 5, soreness: 1, fatigue: 2, motivation: 5 })
    expect((element('check-in-motivation') as HTMLSelectElement).selectedOptions[0].textContent).toBe('5 · Very high')
    submit.click()
    submit.click()
    await vi.waitFor(() => expect(element('check-in-status').textContent).toBe('Check-in saved for today.'))
    const panel = element('check-in-panel') as HTMLDetailsElement
    expect(panel.open).toBe(false)
    expect(submit.disabled).toBe(true)
    panel.open = true
    choose(element, { fatigue: 4 })
    submit.click()
    await vi.waitFor(() => expect(panel.open).toBe(false))
    const saves = requests.filter(request => request.params?.name === 'save_socius_today_check_in')
    expect(saves).toHaveLength(2)
    expect(saves[1].params?.arguments).toEqual({ date, tzOffset: new Date().getTimezoneOffset(),
      checkIn: { stress: 5, sleep: 5, soreness: 1, fatigue: 4, motivation: 5 } })
    expect(requests.some(request => request.method === 'ui/message')).toBe(false)
  })

  it.each(['lost', 'rejected'] as const)('reconciles a %s receipt before any draft handoff', async saveOutcome => {
    const { element, requests, holdNextToday, releaseHeldToday } = mountWidget(initialRecommendation, todayClock(), {
      supportsDraft: true, draftSavingEnabled: true, saveOutcome,
    })
    await vi.waitFor(() => expect(element('today-content').hidden).toBe(false))
    choose(element, usualCheckIn)
    holdNextToday()
    element('check-in-draft').click()
    await vi.waitFor(() => expect(element('check-in-status').textContent).toContain('Checking'))
    const messages = () => requests.filter(request => request.method === 'ui/message')
    expect(messages()).toHaveLength(0)
    releaseHeldToday()
    if (saveOutcome === 'lost') {
      await vi.waitFor(() => expect(messages()).toHaveLength(1))
      expect(JSON.stringify(messages()[0])).toContain('expectedCheckInRevision ' + checkInRevision)
      expect(JSON.stringify(messages()[0])).toContain('expectedLocalDate ' + date)
    } else {
      await vi.waitFor(() => expect(element('check-in-status').textContent).toContain('Could not confirm'))
      expect(messages()).toHaveLength(0)
      expect((element('check-in-stress') as HTMLSelectElement).value).toBe('3')
    }
    expect(requests.filter(request => request.params?.name === 'save_socius_today_check_in')).toHaveLength(1)
  })

  it('keeps a check-in available under a hold and suppresses a delayed draft request', async () => {
    const { element, requests, holdDraft } = mountWidget(initialRecommendation, todayClock(), {
      supportsDraft: true, draftSavingEnabled: true,
    })
    await vi.waitFor(() => expect(element('today-content').hidden).toBe(false))
    choose(element, usualCheckIn)
    holdDraft()
    element('check-in-draft').click()
    await vi.waitFor(() => expect(element('check-in-status').textContent).toContain('Check-in saved'))
    expect(element('check-in-draft').hidden).toBe(true)
    expect(requests.some(request => request.method === 'ui/message')).toBe(false)
  })

  it('keeps a confirmed check-in when the draft handoff is rejected', async () => {
    const { element, requests } = mountWidget(initialRecommendation, todayClock(), {
      supportsDraft: true, draftSavingEnabled: true, draftResponse: 'reject',
    })
    await vi.waitFor(() => expect(element('today-content').hidden).toBe(false))
    choose(element, usualCheckIn)
    element('check-in-draft').click()
    await vi.waitFor(() => expect(element('check-in-status').textContent).toContain('Check-in saved for today. Check chat'))
    expect(requests.filter(request => request.method === 'ui/message')).toHaveLength(1)
    expect(element('training-session').hidden).toBe(true)
  })

  it('announces saved answers only after a fresh read and never writes on refresh', async () => {
    const { element, requests, setSavedCheckIn, holdNextToday, releaseHeldToday, setDraft } =
      mountWidget(initialRecommendation, todayClock(), { draftSavingEnabled: true })
    await vi.waitFor(() => expect(element('today-content').hidden).toBe(false))
    const status = element('check-in-status')
    expect(status.getAttribute('role')).toBe('status')
    expect(status.textContent).toBe('No check-in saved today.')
    setSavedCheckIn(usualCheckIn)
    setDraft(recoveryDraft)
    holdNextToday()
    element('today-refresh').click()
    expect(status.textContent).toBe('No check-in saved today.')
    releaseHeldToday()
    await vi.waitFor(() => expect(status.textContent).toBe('Check-in saved for today.'))
    expect((element('check-in-stress') as HTMLSelectElement).value).toBe('3')
    expect((element('training-session') as HTMLDetailsElement).open).toBe(false)
    expect(element('saved-session-phases').textContent).toContain('Bike20 minutesEffort Easy · Rest None')
    expect(element('schedule-title').textContent).toBe('Aerobic session')
    expect(requests.filter(request => request.method === 'tools/call').map(request => request.params?.name))
      .toEqual(['open_socius_today', 'open_socius_today'])
  })

  it.each([
    ['rest', 'Scheduled rest'], ['none', 'No current plan'], ['unavailable', 'Schedule unavailable'],
    ['unverified', 'Completion not verified'], ['skipped', 'Session skipped'], ['completed', 'Completed · workout linked'],
  ])('distinguishes %s from the saved draft', async (status, title) => {
    const { element } = mountWidget(initialRecommendation, todayClock(), {
      schedule: { status }, savedCheckIn: usualCheckIn, savedDraft: recoveryDraft, draftSavingEnabled: true,
    })
    await vi.waitFor(() => expect(element('schedule-title').textContent).toBe(title))
    if (['rest', 'none', 'unavailable'].includes(status)) expect(element('accepted-plan-details').hidden).toBe(true)
    if (!['rest', 'none'].includes(status)) expect(element('training-session').hidden).toBe(true)
  })

  it('shows the start of an accepted week without scheduling a session today', async () => {
    const { element } = mountWidget(initialRecommendation, todayClock(), {
      schedule: { status: 'none' }, upcomingWeek: { title: 'Winter week', effectiveFrom: '2026-11-21' },
    })
    await vi.waitFor(() => expect(element('schedule-title').textContent).toMatch(/^Starts .*21/))
    expect(element('schedule-label').textContent).toBe('Accepted plan')
    expect(element('schedule-program').textContent).toBe('Winter week')
    expect(element('accepted-plan-details').hidden).toBe(true)
    expect(element('schedule-next').textContent).not.toContain('before accepting')
  })

  it('shows all seven dated slots and expands only the selected workout without sending a message', async () => {
    const days = ['completed', 'rest', 'unverified', 'skipped', 'planned', 'rest', 'planned'].map((status, index) => ({
      date: '2026-11-' + (16 + index), status,
      ...(status === 'rest' ? { title: 'Full rest', focus: 'Skip intervals.' }
        : { title: 'Bench <img src=x>', details: ['155 lb · 3, 4, 5, 6, 7 reps'] }),
    }))
    const { element, requests } = mountWidget(initialRecommendation, todayClock(), {
      currentWeek: { status: 'accepted', startsOn: days[0].date, endsOn: days[6].date, days },
    })
    await vi.waitFor(() => expect(element('current-week').hidden).toBe(false))
    const list = element('current-week-days')
    expect(list.children).toHaveLength(7)
    expect(list.querySelector('[aria-current="date"] time')?.getAttribute('datetime')).toBe(date)
    expect(list.children[1].querySelector('details')).toBeNull()
    expect(list.children[1].textContent).toContain('Full rest')
    expect(list.children[1].textContent).toContain('Skip intervals.')
    expect(list.querySelector('img')).toBeNull()
    expect(list.textContent).toContain('Link unverified')
    expect(list.textContent).toContain('Completed · linked')
    expect(list.querySelector('details[open]')).toBeNull()
    list.children[4].querySelector('summary')!.click()
    expect(list.querySelectorAll('details[open]')).toHaveLength(1)
    expect(list.querySelector('details[open]')?.textContent).toContain('155 lb')
    expect(requests.filter(r => r.method === 'tools/call' || r.method === 'ui/message')).toHaveLength(1)
    element('today-refresh').click()
    await vi.waitFor(() => expect(element('today-refresh-status').textContent).toBe('Today refreshed.'))
    expect(list.querySelector('details[open]')?.textContent).toContain('155 lb')
  })

  it.each([['none', 'No accepted week'], ['unavailable', 'Current week unavailable'], ['accepted', 'Current week unavailable']])(
    'does not display stale week content for %s', async (status, label) => {
      const { element } = mountWidget(initialRecommendation, todayClock(), {
        currentWeek: { status, days: [{ date: '2026-09-14', title: 'Historical session' }] },
      })
      await vi.waitFor(() => expect(element('current-week-status').textContent).toContain(label))
      expect(element('current-week-days').childElementCount).toBe(0)
    },
  )

  it('retains the accepted session and saved draft from a v22 response after rollback', async () => {
    const { element } = mountWidget(initialRecommendation, todayClock(), {
      legacySchedule: true, savedCheckIn: usualCheckIn, savedDraft: recoveryDraft, draftSavingEnabled: true,
    })
    await vi.waitFor(() => expect(element('schedule-title').textContent).toBe('Aerobic session'))
    expect(element('accepted-plan-details').hidden).toBe(false)
    expect(element('saved-session-title').textContent).toBe(recoveryDraft.title)
    expect(element('training-session').hidden).toBe(false)
  })

  it('shows a validated v22 draft without inferring a rest day or plan absence from empty slots', async () => {
    const { element } = mountWidget({ ...initialRecommendation, sessions: [] }, todayClock(), {
      legacySchedule: true, savedCheckIn: usualCheckIn, savedDraft: recoveryDraft, draftSavingEnabled: true,
    })
    await vi.waitFor(() => expect(element('schedule-title').textContent).toBe('Schedule unavailable'))
    expect(element('saved-session-title').textContent).toBe(recoveryDraft.title)
    expect(element('training-session').hidden).toBe(false)
  })

  it('never upgrades a v22 completion to a verified link', async () => {
    const { element } = mountWidget({ ...initialRecommendation,
      sessions: [{ ...initialRecommendation.sessions[0], status: 'completed' }],
    }, todayClock(), { legacySchedule: true })
    await vi.waitFor(() => expect(element('schedule-title').textContent).toBe('Completion not verified'))
    expect(element('sessions').textContent).toContain('Link unverified')
    expect(element('sessions').textContent).not.toContain('Completed · linked')
  })

  it('shows linked completion on refresh and hides the old draft', async () => {
    const { element, setSchedule } = mountWidget(initialRecommendation, todayClock(), {
      savedCheckIn: usualCheckIn, savedDraft: recoveryDraft, draftSavingEnabled: true,
    })
    await vi.waitFor(() => expect(element('saved-session-title').textContent).toBe(recoveryDraft.title))
    setSchedule({ status: 'completed' })
    element('today-refresh').click()
    await vi.waitFor(() => expect(element('schedule-title').textContent).toBe('Completed · workout linked'))
    expect(element('schedule-next').textContent).toContain('monthly training review')
    expect(element('training-session').hidden).toBe(true)
  })

  it('retains historical ratings and their scale as a read-only disclosure', async () => {
    const { element } = mountWidget(initialRecommendation, todayClock(), {
      savedRelativeCheckIn: relativeCheckIn, checkInEnabled: false, oldServer: true,
    })
    await vi.waitFor(() => expect(element('check-in-panel').hidden).toBe(false))
    expect(element('check-in-form').hidden).toBe(true)
    expect(element('check-in-scale').textContent).toBe('Compared with usual')
    expect(element('check-in-answers').textContent).toContain('Sleep · Worse than usual')
  })

  it('keeps a safety hold ahead of the schedule and hides drafting', async () => {
    const { element } = mountWidget({ ...initialRecommendation, reviewBeforeTraining: true }, todayClock(), {
      savedCheckIn: usualCheckIn, savedDraft: recoveryDraft, draftSavingEnabled: true,
    })
    await vi.waitFor(() => expect(element('saved-review').hidden).toBe(false))
    expect(element('saved-review').getAttribute('role')).toBe('alert')
    expect(element('saved-review').compareDocumentPosition(element('schedule-card'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(element('schedule-next').textContent).toContain('before training')
    expect(element('saved-session-draft').hidden).toBe(true)
  })

  it('suppresses stale training after a failed read and offers retry', async () => {
    const { element, failNextRead } = mountWidget()
    await vi.waitFor(() => expect(element('today-content').hidden).toBe(false))
    failNextRead()
    element('today-refresh').click()
    await vi.waitFor(() => expect(element('load-error').hidden).toBe(false))
    expect(element('error-message').getAttribute('role')).toBe('alert')
    expect(element('today-content').hidden).toBe(true)
    element('retry').click()
    await vi.waitFor(() => expect(element('today-content').hidden).toBe(false))
  })

  it.each([['pending', 'Tell chat to accept'], ['accepted', 'Report your actual work']])(
    'shows the %s daily decision and next action', async (sessionDecision, copy) => {
      const { element } = mountWidget(initialRecommendation, todayClock(), {
        savedCheckIn: usualCheckIn, savedDraft: recoveryDraft, draftSavingEnabled: true, sessionDecision,
      })
      await vi.waitFor(() => expect(element('saved-session-decision').textContent).toContain(copy))
    })

  it.each([['first', 'Saved without edits'], ['revised', 'Revised after feedback'], ['unknown', ''], [undefined, '']] as const)(
    'shows only known save status %s for a visible session', async (sessionSaveKind, label) => {
      const { element, holdDraft, widget } = mountWidget(initialRecommendation, todayClock(), {
        savedCheckIn: usualCheckIn, savedDraft: recoveryDraft, draftSavingEnabled: true, sessionSaveKind,
      })
      await vi.waitFor(() => expect(element('saved-session-title').textContent).toBe(recoveryDraft.title))
      expect(element('saved-session-change').textContent).toBe(label)
      expect(element('saved-session-change').hidden).toBe(!label)
      holdDraft()
      vi.setSystemTime(new Date(2026, 10, 20, 14, 1))
      widget.dispatchEvent(new Event('visibilitychange'))
      await vi.waitFor(() => expect(element('saved-session-title').textContent).toBe(''))
      expect(element('saved-session-change').textContent).toBe('')
    },
  )

  it('clears the previous check-in and reads the new day when the widget regains focus', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, 20, 23, 59))
    const { widget, element, requests, setTodayDate } = mountWidget(initialRecommendation, Date, { savedCheckIn: usualCheckIn })
    await vi.waitFor(() => expect(element('check-in-status').textContent).toBe('Check-in saved for today.'))
    const workout = element('last-workout') as HTMLDetailsElement
    workout.open = true

    vi.setSystemTime(new Date(2026, 10, 21, 0, 1))
    setTodayDate('2026-11-21')
    widget.defaultView!.dispatchEvent(new Event('focus'))

    await vi.waitFor(() => expect(element('today-date').getAttribute('datetime')).toBe('2026-11-21'))
    expect(element('today-content').hidden).toBe(false)
    expect((element('check-in-panel') as HTMLDetailsElement).open).toBe(true)
    expect((element('check-in-stress') as HTMLSelectElement).value).toBe('')
    expect(element('check-in-status').textContent).toBe('No check-in saved today.')
    expect(element('check-in-answers').textContent).toBe('')
    expect(workout.open).toBe(false)
    expect(requests.filter(request => request.params?.name === 'open_socius_today').at(-1)?.params?.arguments)
      .toEqual({ tzOffset: expect.any(Number) })
  })

  it('shows the current wake day in progress and preserves the UTC label in details', async () => {
    const { element, setRecovery } = mountWidget(initialRecommendation, todayClock())
    await vi.waitFor(() => expect(element('today-content').hidden).toBe(false))
    setRecovery({ status: 'fresh', storedDate: '2026-11-19', currentForLocalDate: '2026-11-20' })
    element('whoop-refresh').click()
    await vi.waitFor(() => expect(element('progress-recovery').textContent).toBe('79% · Current · 2026-11-20'))
    expect(element('recovery-dates').querySelector('time')?.dateTime).toBe('2026-11-19')
  })

  it('refreshes saved training and WHOOP data on same-day foreground and coalesces overlapping events', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, 20, 14))
    const {
      widget, element, requests, setRecovery, holdNextToday, releaseHeldToday,
    } = mountWidget(initialRecommendation, Date, { savedCheckIn: usualCheckIn })
    await vi.waitFor(() => expect(element('today-content').hidden).toBe(false))
    const workout = element('last-workout') as HTMLDetailsElement
    workout.open = true
    const foreground = () => widget.defaultView!.dispatchEvent(new Event('focus'))
    const todayCalls = () => requests.filter(request => request.params?.name === 'open_socius_today')

    setRecovery({
      recoveryScore: 64, sleepScoreStatus: 'stale',
      recoveryUpdatedAt: '2026-11-20T12:30:00Z',
      sleepUpdatedAt: '2026-11-19T13:30:00Z',
      strainUpdatedAt: '2026-11-20T13:30:00Z',
      lastSyncAt: '2026-11-20T14:00:00Z',
    })
    foreground()
    expect(todayCalls()).toHaveLength(1)
    holdNextToday()
    vi.setSystemTime(new Date(2026, 10, 20, 14, 1))
    foreground()
    widget.dispatchEvent(new Event('visibilitychange'))
    expect(todayCalls()).toHaveLength(2)
    expect(element('today-content').hidden).toBe(false)
    expect(element('recovery-percent').textContent).toBe('79%')
    releaseHeldToday()

    await vi.waitFor(() => expect(element('recovery-percent').textContent).toBe('64%'))
    foreground()
    expect(todayCalls()).toHaveLength(2)
    expect(element('sleep-note').hidden).toBe(false)
    expect(element('recovery-score-note').hidden).toBe(true)
    expect(Array.from(element('recovery-dates').querySelectorAll('time')).map(time => time.dateTime)).toEqual([
      '2026-11-20T12:30:00Z', '2026-11-19T13:30:00Z', '2026-11-20T13:30:00Z', '2026-11-20T14:00:00Z',
    ])
    expect((element('check-in-sleep') as HTMLSelectElement).value).toBe('3')
    expect(workout.open).toBe(true)
    expect(todayCalls().at(-1)?.params?.arguments).toEqual({ tzOffset: expect.any(Number) })
  })

  it('rereads stored WHOOP metrics every two minutes only while the card is visible', async () => {
    const { widget, element, requests, intervals, setRecovery } = mountWidget(initialRecommendation, todayClock(), { captureIntervals: true })
    await vi.waitFor(() => expect(element('today-content').hidden).toBe(false))
    expect([...intervals.values()].map(timer => timer.delay)).toEqual([120_000])

    setRecovery({ recoveryScore: 61, strainScore: 9 })
    vi.setSystemTime(new Date(2026, 10, 20, 14, 2))
    intervals.values().next().value!.callback()
    await vi.waitFor(() => expect(element('recovery-percent').textContent).toBe('61%'))
    expect(requests.at(-1)?.params?.arguments).toEqual({ tzOffset: expect.any(Number), whoopOnly: true })
    expect(element('strain-score-value').textContent).toBe('9.0')

    Object.defineProperty(widget, 'visibilityState', { value: 'hidden', configurable: true })
    widget.dispatchEvent(new Event('visibilitychange'))
    expect(intervals.size).toBe(0)
    Object.defineProperty(widget, 'visibilityState', { value: 'visible', configurable: true })
    widget.dispatchEvent(new Event('visibilitychange'))
    expect(intervals.size).toBe(1)
    const card = element('whoop-panel') as HTMLDetailsElement
    card.open = false
    card.dispatchEvent(new Event('toggle'))
    expect(intervals.size).toBe(0)
  })

  it('refreshes WHOOP immediately on request and retains displayed metrics if the read fails', async () => {
    const { element, requests, setRecovery, failNextRead } = mountWidget(initialRecommendation, todayClock())
    await vi.waitFor(() => expect(element('today-content').hidden).toBe(false))
    failNextRead()
    element('whoop-refresh').click()
    await vi.waitFor(() => expect(element('whoop-refresh-status').textContent).toBe('Could not check saved WHOOP data. Try again.'))
    expect(element('recovery-percent').textContent).toBe('79%')

    setRecovery({ recoveryScore: 63 })
    element('whoop-refresh').click()
    await vi.waitFor(() => expect(element('recovery-percent').textContent).toBe('63%'))
    expect(element('whoop-refresh-status').textContent).toBe('Showing updated WHOOP readings.')
    expect(requests.at(-1)?.params?.arguments).toEqual({ tzOffset: expect.any(Number), whoopOnly: true })
  })

  it('shows the manual WHOOP check beside the button and keeps the result through a passive read', async () => {
    const { widget, element, setRecovery, holdNextToday, releaseHeldToday } = mountWidget(initialRecommendation, todayClock())
    await vi.waitFor(() => expect(element('today-content').hidden).toBe(false))
    const button = element('whoop-refresh') as HTMLButtonElement
    const status = element('whoop-refresh-status')
    expect(button.nextElementSibling).toBe(status)
    expect(status.getAttribute('role')).toBe('status')

    setRecovery({ lastSyncAt: '2026-11-20T14:00:00Z' })
    holdNextToday()
    button.click()
    expect(button.disabled).toBe(true)
    expect(status.textContent).toBe('Checking for saved WHOOP updates…')
    releaseHeldToday()

    const unchanged = 'Your last check found no new saved WHOOP readings.'
    await vi.waitFor(() => expect(status.textContent).toBe(unchanged))
    expect(button.disabled).toBe(false)

    setRecovery({ recoveryScore: 62 })
    vi.setSystemTime(new Date(2026, 10, 20, 14, 1))
    widget.defaultView!.dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(element('recovery-percent').textContent).toBe('62%'))
    expect(status.textContent).toBe(unchanged)
  })

  it('opens the existing WHOOP settings through a supported host', async () => {
    const { element, requests } = mountWidget(initialRecommendation, todayClock(), { supportsRecordsLink: true })
    await vi.waitFor(() => expect(element('today-content').hidden).toBe(false))
    const settings = element('whoop-settings')
    expect(settings.hidden).toBe(false)
    settings.click()
    expect(requests.at(-1)).toMatchObject({
      method: 'ui/open-link', params: { url: 'https://www.sociusfit.com/profile#whoop' },
    })
  })

  it('refreshes the preceding WHOOP score for the displayed workout and clears an invalidated pair', async () => {
    const workoutAt = '2026-11-19T15:30:00Z'
    const recoveryUpdatedAt = '2026-11-19T13:00:00Z'
    const unpaired = { status: 'recovery_unavailable', rpe: 7, workoutAt, recoveryScore: null, recoveryUpdatedAt: null } as const
    const paired = { ...unpaired, status: 'paired', recoveryScore: 72, recoveryUpdatedAt } as const
    const { widget, element, setRecovery } = mountWidget(initialRecommendation, todayClock(), {
      sessionEffort: unpaired, workoutRecoveryKey: 'displayed-revision',
    })
    await vi.waitFor(() => expect(element('today-content').hidden).toBe(false))
    const comparison = element('workout-recovery-metrics')
    expect(element('workout-recovery-note').hidden).toBe(false)

    setRecovery({ sessionEffort: paired })
    vi.setSystemTime(new Date(2026, 10, 20, 14, 1))
    widget.defaultView!.dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(comparison.textContent).toContain('72%'))
    expect(element('workout-recovery-note').hidden).toBe(true)
    expect(Array.from(comparison.querySelectorAll('time'), time => time.dateTime)).toEqual([recoveryUpdatedAt, workoutAt])

    setRecovery({ sessionEffort: unpaired })
    vi.setSystemTime(new Date(2026, 10, 20, 14, 2))
    widget.defaultView!.dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(element('workout-recovery-note').hidden).toBe(false))
    expect(comparison.textContent).toContain('Session RPE7 / 10')
    expect(comparison.textContent).not.toContain('72%')
  })

  it.each(['changed-revision', undefined])('keeps the displayed workout comparison on refresh with key %s', async key => {
    const workoutAt = '2026-11-19T15:30:00Z'
    const recoveryUpdatedAt = '2026-11-19T13:00:00Z'
    const paired = { status: 'paired', rpe: 7, workoutAt, recoveryScore: 72, recoveryUpdatedAt } as const
    const { element, setRecovery, setWorkoutRecoveryKey } = mountWidget(initialRecommendation, todayClock(), {
      sessionEffort: paired, workoutRecoveryKey: 'displayed-revision',
    })
    await vi.waitFor(() => expect(element('today-content').hidden).toBe(false))
    const comparison = element('workout-recovery-metrics')
    expect(comparison.textContent).toContain('72%')

    setWorkoutRecoveryKey(key)
    setRecovery({ recoveryScore: 64, sessionEffort: { ...paired, recoveryScore: 56 } })
    element('whoop-refresh').click()
    await vi.waitFor(() => expect(element('recovery-percent').textContent).toBe('64%'))
    expect(comparison.textContent).toContain('72%')
    expect(comparison.textContent).not.toContain('56%')
  })

  it('loads progress on expansion and keeps record availability independent from the workout summary', async () => {
    const { element, requests, setTrainingProgress, widget } = mountWidget(initialRecommendation, todayClock(), { supportsRecordsLink: true })
    await vi.waitFor(() => expect(element('show-activity').hidden).toBe(false))
    element('show-activity').click()
    const panel = element('training-progress') as HTMLDetailsElement
    const progressReads = () => requests.filter(request => request.params?.name === 'read_socius_training_progress')
    expect(panel.open).toBe(false)
    expect(progressReads()).toHaveLength(0)
    panel.querySelector('summary')!.click()
    await vi.waitFor(() => expect(element('training-progress-content').hidden).toBe(false))
    expect(progressReads()).toHaveLength(1)
    expect(element('progress-month-label').textContent).toBe('Workouts in November 2026')
    expect(element('progress-month-workouts').textContent).toBe('3')
    expect(element('progress-all-workouts').textContent).toBe('12')
    expect(element('progress-strength').textContent).toBe('8')
    expect(element('progress-metcons').textContent).toBe('4')
    expect(element('progress-cardio').textContent).toBe('5')
    expect(element('progress-record-count').textContent).toBe('1 improvement this month')
    expect(element('progress-recent-records').textContent).toContain('<img src=x> Front squat')
    expect(element('progress-recent-records').textContent).toContain('185 lbs')
    expect(widget.querySelector('#progress-recent-records img')).toBeNull()

    expect(element('training-records-link').hidden).toBe(false)
    element('training-records-link').click()
    expect(requests).toContainEqual(expect.objectContaining({
      method: 'ui/open-link', params: { url: 'https://www.sociusfit.com/pr-history' },
    }))

    setTrainingProgress({ workouts: null, records: { entries: [], monthCount: 0 } })
    element('training-progress-refresh').click()
    await vi.waitFor(() => expect(element('progress-record-note').textContent).toContain('first results establish a baseline'))
    expect(element('progress-workout-counts').hidden).toBe(true)
    expect(element('progress-workout-note').textContent).toContain('could not load')
    expect(element('progress-record-count').hidden).toBe(true)
  })

  it('opens History on the last workout and jumps directly to another workout date', async () => {
    const { widget, element, requests, setMealCount } = mountWidget({
      status: 'unscheduled', source: 'accepted_plan', title: 'No workout scheduled today', reason: null, sessions: [],
    }, undefined, { lastWorkoutDate: '2026-11-18' })
    await vi.waitFor(() => expect(element('today-content').hidden).toBe(false))
    expect(element('accepted-plan-details').hidden).toBe(true)
    for (const id of retiredControls) expect(widget.getElementById(id)).toBeNull()

    expect(element('show-today').textContent).toBe('Today')
    expect(element('show-activity').textContent).toBe('History')
    element('show-activity').click()
    await vi.waitFor(() => expect(element('activity-card').hidden).toBe(false))
    expect(element('view-title').textContent).toBe('History')
    const workoutDate = element('activity-date') as HTMLInputElement
    expect(widget.querySelector('label[for="activity-date"]')?.textContent?.trim()).toBe('Workout and meal date')
    expect(workoutDate.type).toBe('date')
    expect(workoutDate.max).toBe(date)
    expect(workoutDate.value).toBe('2026-11-18')
    expect(element('activity-workouts').textContent).toContain('Front squat · 3 sets')
    expect(widget.querySelector('[data-correct="workouts"]')).toBeNull()
    widget.querySelector<HTMLButtonElement>('[data-correct="meals"] button')!.click()
    expect(widget.querySelector('[data-correct="meals"] [role="status"]')?.textContent).toContain('meal from 2026-11-18')

    workoutDate.value = '2026-11-07'
    workoutDate.dispatchEvent(new Event('change', { bubbles: true }))
    await vi.waitFor(() => expect(element('activity-workouts').textContent).toContain('Dumbbell row · 3 sets'))
    expect(element('activity-card-date').getAttribute('datetime')).toBe('2026-11-07')
    expect(element('activity-workouts').textContent).toContain('Revised')
    expect(element('activity-meals').textContent).toContain('Turkey sandwich')
    expect(element('activity-card').querySelector('[data-correct]')).toBeNull()

    workoutDate.value = '2026-11-21'
    workoutDate.dispatchEvent(new Event('change', { bubbles: true }))
    expect(element('activity-load').textContent).toBe('Choose a date on or before today.')
    expect(requests.filter(request => request.params?.name === 'show_socius_activity').map(request => request.params?.arguments))
      .toMatchObject([{ date: '2026-11-18' }, { date: '2026-11-07' }])

    element('show-nutrition').click()
    await vi.waitFor(() => expect(element('nutrition-refresh').hidden).toBe(false))
    expect(widget.getElementById('nutrition-log')).toBeNull()
    expect(element('nutrition-meal-count').textContent).toBe('0 saved meals')
    expect(element('nutrition-week').hidden).toBe(true)
    setMealCount(1)
    element('nutrition-refresh').click()
    await vi.waitFor(() => expect(element('nutrition-meal-count').textContent).toBe('1 saved meal'))
    expect(element('nutrition-progress').textContent).toContain('30 g')
    expect(requests.filter(request => request.method === 'ui/message')).toHaveLength(0)
  })

  it('opens the week-to-date summary on Nutrition and refreshes both daily and weekly progress through the host', async () => {
    const { widget, element, requests, setMealCount, setNutritionWeek, setTodayDate } = mountWidget(initialRecommendation, undefined, {
      nutritionTargets: dailyNutritionTargets,
    })
    setMealCount(1)
    setNutritionWeek(nutritionWeek)
    const nutritionCalls = () => requests.filter(request => request.params?.name === 'read_socius_nutrition')
    const proteinProgress = () => widget.querySelector<HTMLProgressElement>('#nutrition-week-progress [aria-label="Protein week-to-date progress"]')

    await vi.waitFor(() => expect(element('show-nutrition').hidden).toBe(false))
    expect(nutritionCalls()).toHaveLength(0)
    element('show-nutrition').click()
    await vi.waitFor(() => expect(element('nutrition-refresh').hidden).toBe(false))
    expect(nutritionCalls()).toHaveLength(1)
    expect(nutritionCalls()[0].params?.arguments).toEqual({ timezone: expect.any(String) })
    expect(element('nutrition-progress').textContent).toContain('30 g / 120 g')

    const week = element('nutrition-week') as HTMLDetailsElement
    const summary = week.querySelector<HTMLElement>('summary')!
    expect(week.hidden).toBe(false)
    expect(summary.textContent?.trim()).toMatch(/week to date/i)
    expect(element('nutrition-week-panel').hidden).toBe(true)
    widget.querySelector<HTMLButtonElement>('[data-nutrition-view="week"]')!.click()
    expect(element('nutrition-week-panel').hidden).toBe(false)
    expect(element('nutrition-today-panel').hidden).toBe(true)
    expect(week.open).toBe(true)
    expect(element('nutrition-week-range').textContent).toMatch(/16.*20/)
    expect(element('nutrition-week-coverage').textContent).toContain('4 of 5 days with saved meals.')
    expect(proteinProgress()).not.toBeNull()
    expect(proteinProgress()!.value / proteinProgress()!.max).toBeCloseTo(0.75)
    expect(element('nutrition-week-progress').textContent).toContain('75%')

    setMealCount(2)
    setNutritionWeek({ ...nutritionWeek, totals: { ...nutritionWeek.totals, protein: 480 } })
    element('nutrition-refresh').click()
    await vi.waitFor(() => expect(element('nutrition-week-progress').textContent).toContain('80%'))
    expect(week.open).toBe(true)
    expect(element('nutrition-meal-count').textContent).toBe('2 saved meals')
    expect(element('nutrition-progress').textContent).toContain('60 g / 120 g')
    expect(nutritionCalls()).toHaveLength(2)

    setTodayDate('2026-11-23')
    setMealCount(0)
    setNutritionWeek({
      ...nutritionWeek, startDate: '2026-11-23', endDate: '2026-11-23', days: 1, loggedDays: 0, mealStatus: 'no_records',
      totals: { protein: 0, carbs: 0, fat: 0, calories: 0 }, targets: dailyNutritionTargets,
    })
    element('nutrition-refresh').click()
    await vi.waitFor(() => expect(element('nutrition-week-range').textContent).toMatch(/23/))
    expect(element('nutrition-week-coverage').textContent).toContain('0 of 1 day with saved meals.')
    expect(proteinProgress()!.value).toBe(0)
    expect(element('nutrition-week-progress').textContent).toContain('0%')
    expect(element('nutrition-meal-count').textContent).toBe('0 saved meals')
    expect(element('nutrition-progress').textContent).toContain('0 g / 120 g')
    expect(nutritionCalls()).toHaveLength(3)
    widget.querySelector<HTMLButtonElement>('[data-nutrition-view="today"]')!.click()
    expect(element('nutrition-week-panel').hidden).toBe(true)
    expect(element('nutrition-today-panel').hidden).toBe(false)
    expect(requests.filter(request => request.method === 'ui/message')).toHaveLength(0)
  })

  it('preserves daily nutrition when weekly totals are unavailable or missing from an older host response', async () => {
    const { widget, element, setMealCount, setNutritionWeek } = mountWidget(initialRecommendation, undefined, {
      nutritionTargets: dailyNutritionTargets,
    })
    setMealCount(1)
    setNutritionWeek(nutritionWeek)
    await vi.waitFor(() => expect(element('show-nutrition').hidden).toBe(false))
    element('show-nutrition').click()
    await vi.waitFor(() => expect(element('nutrition-week').hidden).toBe(false))
    element('nutrition-week').querySelector('summary')!.click()
    expect(element('nutrition-week-progress').textContent).toContain('75%')

    setNutritionWeek({ ...nutritionWeek, mealStatus: 'partial', loggedDays: null })
    element('nutrition-refresh').click()
    await vi.waitFor(() => expect(element('nutrition-week-progress').textContent).toContain('450 g subtotal'))
    expect(element('nutrition-week-progress').textContent).toContain('600 g target')
    expect(element('nutrition-week-coverage').textContent).toContain('Logged-day coverage is unavailable.')
    expect(widget.querySelectorAll('#nutrition-week-progress progress')).toHaveLength(0)
    expect(element('nutrition-week-progress').textContent).not.toContain('75%')
    expect(element('nutrition-card').hidden).toBe(false)
    expect(element('nutrition-progress').textContent).toContain('30 g / 120 g')

    setNutritionWeek({ ...nutritionWeek, mealStatus: 'unavailable', loggedDays: null, totals: null })
    element('nutrition-refresh').click()
    await vi.waitFor(() => expect(element('nutrition-week-meal-note').textContent).toBe('Logged macro totals are unavailable.'))
    expect(element('nutrition-week-coverage').textContent).toContain('Logged-day coverage is unavailable.')
    expect(widget.querySelectorAll('#nutrition-week-progress progress')).toHaveLength(0)
    expect(element('nutrition-week-progress').textContent).not.toContain('75%')
    expect(element('nutrition-card').hidden).toBe(false)
    expect(element('nutrition-progress').textContent).toContain('30 g / 120 g')

    setNutritionWeek({ ...nutritionWeek, days: 0 })
    element('nutrition-refresh').click()
    await vi.waitFor(() => expect(element('nutrition-week').textContent).toContain('Week-to-date nutrition is unavailable.'))
    expect(element('nutrition-week').hidden).toBe(false)
    expect(element('nutrition-week-progress').children).toHaveLength(0)
    expect(element('nutrition-card').hidden).toBe(false)
    expect(element('nutrition-progress').textContent).toContain('30 g / 120 g')

    setNutritionWeek()
    element('nutrition-refresh').click()
    await vi.waitFor(() => expect(element('nutrition-week').hidden).toBe(true))
    expect(element('nutrition-card').hidden).toBe(false)
    expect(element('nutrition-progress').textContent).toContain('30 g / 120 g')
    expect(element('nutrition-progress').textContent).toContain('90 g left')
    expect(element('nutrition-meal-count').textContent).toBe('1 saved meal')
  })
})
