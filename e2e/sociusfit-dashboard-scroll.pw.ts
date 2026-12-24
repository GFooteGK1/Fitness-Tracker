import { expect, test, type Locator, type Page } from '@playwright/test'
import { sociusActivityHtml } from '../app/lib/coach/activity-app-ui'
import { sessionDraftHtml } from '../app/lib/coach/session-draft-app-ui'
import { nutritionWriteResourceContents } from '../app/lib/coach/nutrition-write-card'
import { sociusTodayHtml } from '../app/lib/coach/today-app-ui'
import { pairNutritionCycles } from '../app/lib/nutrition-cycle-meals'
import { nutritionChartData } from '../app/lib/coach/nutrition-chart-data'
import { trendsWindow } from '../app/lib/body-composition/read-trends'
import { buildNutritionDays } from '../app/lib/body-composition/trends'

const date = '2026-11-23'
const readAt = '2026-11-23T18:00:00Z'
const latestWorkoutDate = '2026-11-19'
const finalWorkoutDetail = 'Cooldown: easy walk · 5 min'
const toolResults = {
  open_socius_today: {
    today: {
      date, readAt, recentWork: [], assessment: { status: 'missing' },
      schedule: { status: 'planned', programTitle: 'Strength · Week 3' },
      sessions: [{ title: 'Bench press ladder', status: 'planned', details: ['155 lb · 3, 4, 5, 6, 7 reps'] }],
      recovery: { status: 'saved', recoveryScoreStatus: 'stored', recoveryScore: 36, sleepPerformance: 79, strainScore: 0.5 },
      lastWorkout: {
        status: 'available', date: latestWorkoutDate,
        movements: [{ name: 'Front squat', measurements: ['3 sets × 5 reps'] }],
      },
    },
    checkInEnabled: true, activityEnabled: true, nutritionEnabled: true,
  },
  show_socius_activity: {
    activity: {
      date: latestWorkoutDate, timezone: 'America/Chicago',
      corrections: { meals: true, workouts: true },
      meals: { status: 'available', entries: [{ label: 'Lunch', sourceLabel: 'Text entry', revision: 2, details: ['Chicken salad', '467 kcal estimated'] }] },
      workouts: { status: 'available', entries: [{
        label: 'Strength session', revision: 1,
        details: [...Array.from({ length: 16 }, (_, index) => `Saved set ${index + 1} · 5 reps`), finalWorkoutDetail],
      }] },
    },
  },
  read_socius_training_progress: {
    progress: {
      timezone: 'America/Chicago',
      workouts: { currentMonth: 'November 2026', monthToDate: 7, totalWorkouts: 40, strengthSessions: 20, metcons: 8, cardio: 17 },
      records: {
        monthCount: 3,
        entries: [{
          exercise: 'Single-arm overhead kettlebell reverse lunge with a long recorded movement name',
          type: 'Max weight', date: '2026-11-18', value: '62.5 lbs',
        }],
      },
    },
  },
  read_socius_nutrition: {
    nutrition: {
      date, readAt, timezone: 'America/Chicago', mealCount: 2, mealStatus: 'available', targetStatus: 'available',
      totals: { protein: 68, carbs: 84, fat: 31, calories: 887 },
      targets: { protein: 155, carbs: 210, fat: 70, calories: 2090 },
      mealList: { complete: true, entries: [
        { id: 'meal-1', timing: 'breakfast', calories: 420, protein: 31, itemsComplete: true,
          items: [{ food: 'Scrambled eggs', portion: '2 large' }] },
        { id: 'meal-2', timing: 'lunch', calories: 467, protein: 37, itemsComplete: true,
          items: [{ food: 'Chicken salad', portion: '1 bowl' }] },
      ] },
      weekToDate: {
        startDate: date, endDate: date, days: 1, loggedDays: 1, mealStatus: 'available', targetStatus: 'available',
        totals: { protein: 68, carbs: 84, fat: 31, calories: 887 },
        targets: { protein: 155, carbs: 210, fat: 70, calories: 2090 },
      },
    },
  },
}

type HostRequest = {
  method: string
  params?: {
    name?: keyof typeof toolResults | 'save_socius_today_check_in' | 'get_nutrition_trends' | 'get_monthly_training_review'
    arguments?: { checkIn?: Record<string, number>; days?: number; timezone?: string; date?: string, whoopOnly?: boolean }
    content?: { text: string }[]
  }
}

const hostContext = { displayMode: 'fullscreen', platform: 'mobile', theme: 'dark' }

function defaultHostResponse({ method, params }: HostRequest) {
  if (method === 'ui/initialize') return { hostContext }
  const name = params?.name
  if (name === 'show_socius_activity' && params?.arguments?.date) {
    return { _meta: { activity: { ...toolResults[name].activity, date: params.arguments.date } } }
  }
  if (name === 'get_monthly_training_review') return { structuredContent: { review: {
    schemaVersion: 1, window: { month: '2026-11', timezone: 'America/Chicago', observedThroughDate: date },
    adherence: { status: 'available', followThrough: { linkedCompletions: 2, sessionsDueForReview: 3 } },
    resistanceExposure: { status: 'partial', counted: { physicalSets: 5, recordedRepetitions: 25, setsWithUnknownEffort: 5 },
      coverage: { notCounted: [{ date: '2026-11-14', reason: 'Imported quantities need review.' }],
        partialWeeks: [{ observedStartsOn: date, observedEndsOn: date }] } },
    goalOutcomes: { status: 'not_assessed', reason: 'no_linked_baseline' },
  } } }
  return { _meta: name && name !== 'save_socius_today_check_in' && name !== 'get_nutrition_trends' ? toolResults[name] : undefined }
}

async function openDashboard(page: Page, respond: (request: HostRequest) => unknown = defaultHostResponse, html = sociusTodayHtml) {
  if (html === sociusTodayHtml) await page.clock.install({ time: new Date(readAt) })
  await page.exposeFunction('sociusHostResponse', respond)
  await page.route('**/socius-test-widget', route => route.fulfill({
    contentType: 'text/html; charset=utf-8', body: html,
  }))
  await page.route('**/socius-test-host', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>
        body { margin: 0; overflow: hidden; }
        iframe { position: fixed; inset: 0; width: 100%; height: 100%; border: 0; }
        #composer { position: fixed; inset: auto 0 0; height: 140px; background: #20272b; color: white; }
      </style>
      <iframe title="SociusFit" sandbox="allow-scripts allow-forms" src="/socius-test-widget"></iframe>
      <div id="composer">ChatGPT follow-up composer</div>
      <script>
        const widget = document.querySelector('iframe');
        window.addEventListener('message', async event => {
          if (event.source !== widget.contentWindow || event.data?.id == null) return;
          const { id } = event.data;
          const result = await window.sociusHostResponse(event.data);
          event.source.postMessage({ jsonrpc: '2.0', id, result }, '*');
        });
      </script>`,
  }))
  await page.goto('/socius-test-host')
  return page.frameLocator('iframe[title="SociusFit"]')
}

for (const theme of ['light', 'dark']) {
  const [background, surface, ink, muted, accent, danger] = theme === 'light'
    ? ['rgb(233, 238, 245)', 'rgb(255, 255, 255)', 'rgb(0, 23, 63)', 'rgb(81, 88, 99)', 'rgb(71, 99, 17)', 'rgb(165, 43, 50)']
    : ['rgb(22, 25, 29)', 'rgb(34, 37, 42)', 'rgb(230, 236, 245)', 'rgb(170, 178, 191)', 'rgb(213, 245, 152)', 'rgb(255, 173, 178)']
  test('checks in by keyboard on a narrow phone in ' + theme, async ({ page }, info) => {
    await page.setViewportSize({ width: 320, height: 844 })
    const saves: HostRequest[] = []
    const saved = toolResults.open_socius_today
    const widget = await openDashboard(page, request => {
      if (request.method === 'ui/initialize') return { hostContext: { ...hostContext, theme } }
      if (request.params?.name === 'save_socius_today_check_in') {
        saves.push(request)
        return { _meta: { savedCheckIn: request.params.arguments } }
      }
      if (request.params?.name === 'open_socius_today' && saves.length) {
        const assessment = { status: 'saved', scale: '1-to-5', checkIn: saves[0].params?.arguments?.checkIn }
        return { _meta: { ...saved, today: { ...saved.today, assessment } } }
      }
      return defaultHostResponse(request)
    })
    const panel = widget.locator('#check-in-panel')
    await expect(panel.locator('summary')).toHaveText('Morning check-in')
    for (const field of ['Stress', 'Fatigue', 'Sleep', 'Soreness', 'Motivation']) {
      const input = panel.getByRole('combobox', { name: field })
      await expect(input).toHaveValue('')
      await input.press('End')
      await expect(input).toHaveValue('5')
      expect(await input.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)
    }
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    const submit = panel.getByRole('button', { name: 'Save check-in', exact: true })
    await submit.focus()
    await page.screenshot({ path: info.outputPath('morning.png') })
    await submit.press('Enter')
    await expect(widget.locator('#check-in-status')).toHaveText('Check-in saved for today.')
    await expect(panel.locator('summary')).toBeFocused()
    await expect(panel).toHaveJSProperty('open', false)
    expect(saves).toHaveLength(1)
    expect(saves[0].params?.arguments).toMatchObject({ date, tzOffset: 360 })
  })

  test('week, history, chat correction and progress in ' + theme, async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const calls: HostRequest[] = []
    const saved = toolResults.open_socius_today
    const currentWeek = { status: 'accepted', startsOn: date, endsOn: '2026-11-29', days: [
      { date, ...saved.today.sessions[0] },
      { date: '2026-11-24', status: 'rest', title: 'Full rest', focus: 'Skip intervals.' },
      ...[25, 26, 27, 28, 29].map(day => ({ date: '2026-11-' + day, status: 'rest' })),
    ] }
    let fail = false
    const widget = await openDashboard(page, request => {
      calls.push(request)
      if (request.method === 'ui/initialize') return { hostContext: { ...hostContext, theme }, hostCapabilities: { message: { text: {} } } }
      if (request.method === 'ui/message') return {}
      if (request.params?.name === 'open_socius_today') return { _meta: { ...saved, today: { ...saved.today, currentWeek } } }
      if (fail && request.params?.name === 'show_socius_activity') return { isError: true }
      return defaultHostResponse(request)
    })
    await expect(widget.locator('#current-week-days > li')).toHaveCount(7)
    await expect(widget.locator('#current-week-days > li').nth(1)).toContainText('Skip intervals.')
    await widget.locator('#current-week [aria-current="date"] summary').press('Enter')
    await expect(widget.locator('#current-week .week-dose')).toContainText('155 lb')
    await widget.locator('#show-activity').press('Enter')
    await expect(widget.locator('body')).toHaveCSS('background-color', background)
    await expect(widget.locator('#view-title')).toHaveCSS('color', ink)
    await expect(widget.locator('#show-activity')).toHaveCSS('background-color', accent)
    await expect(widget.locator('#activity-card')).toHaveCSS('background-color', surface)
    const lunch = widget.locator('#activity-meals summary')
    await lunch.press('Enter')
    await expect(lunch).toHaveCSS('outline-color', accent)
    await expect(widget.locator('#activity-meals .activity-detail')).toHaveCSS('color', muted)
    await expect(widget.locator('#activity-meals .activity-detail')).toContainText('467 kcal estimated')
    await expect(widget.locator('#activity-meals')).toContainText('Text entry')
    await page.screenshot({ path: info.outputPath('history.png') })
    await widget.locator('[data-correct="meals"] button').press('Enter')
    await expect(widget.locator('[data-correct="meals"] [role="status"]')).toContainText('Continue in chat')
    const messages = calls.filter(call => call.method === 'ui/message')
    expect(messages).toHaveLength(1)
    expect(messages[0].params?.content?.[0].text).toContain('meal from ' + latestWorkoutDate)
    expect(JSON.stringify(messages)).not.toMatch(/Chicken salad|467/)
    fail = true
    await widget.locator('#activity-refresh').press('Enter')
    await expect(widget.locator('#activity-load')).toHaveCSS('color', danger)
    await expect(widget.locator('#activity-card')).toBeHidden()
    expect(calls.some(call => call.params?.name === 'get_monthly_training_review')).toBe(false)
    await widget.locator('#training-progress > summary').press('Enter')
    await expect(widget.locator('#progress-adherence')).toContainText('2 of 3')
    await expect(widget.locator('#progress-exposure')).toContainText('5 resistance sets · 25 recorded reps')
    await expect(widget.locator('#progress-nutrition')).toContainText('887 kcal logged')
    await expect(widget.locator('#progress-recovery')).toContainText('36%')
    await page.screenshot({ path: info.outputPath('progress.png') })
    await widget.locator('#progress-review-toggle').press('Enter')
    await expect(widget.locator('#progress-review-details')).toContainText('Imported quantities need review.')
    await widget.locator('#show-nutrition').press('Enter')
    await expect(widget.locator('#nutrition-daily')).toHaveCSS('background-color', surface)
    await expect(widget.locator('#nutrition-date')).toHaveCSS('color', ink)
    await expect(widget.locator('#nutrition-nav [aria-pressed=true]')).toHaveCSS('color', accent)
    await page.screenshot({ path: info.outputPath('nutrition.png') })
    expect(calls.filter(call => call.method === 'tools/call').map(call => call.params?.name))
      .not.toEqual(expect.arrayContaining(['amend_meal']))
  })

  for (const [html, status, result] of [
    [sociusActivityHtml, '#inline-status', { _meta: toolResults.show_socius_activity }],
    [sessionDraftHtml, '#draft-status', { isError: true }],
    [nutritionWriteResourceContents.text, '#status', { structuredContent: { review: { title: 'Review weight', lines: ['180 lb'] } }, _meta: { nutritionProposal: 'synthetic' } }],
  ] as const) {
    test('inline ' + status + ' follows host theme in ' + theme, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 568 })
      const widget = await openDashboard(page, request => request.method === 'ui/initialize'
        ? { hostContext: { ...hostContext, theme, displayMode: 'inline' } }
        : { isError: true, structuredContent: { status: 'saved' } }, html)
      await expect(widget.locator('html')).toHaveAttribute('data-theme', theme)
      await page.locator('iframe').evaluate((frame: HTMLIFrameElement, params) =>
        frame.contentWindow!.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params }, '*'), result)
      await expect(widget.locator('body')).toHaveCSS('background-color', background)
      await expect(widget.locator('body')).toHaveCSS('color', ink)
      await expect(widget.locator('.socius-card:visible').first()).toHaveCSS('background-color', surface)
      if (status === '#inline-status') {
        await expect(widget.locator('#activity-meals')).toContainText('Chicken salad')
      } else if (status === '#status') {
        await expect(widget.locator('#confirm')).toHaveCSS('background-color', accent)
        await widget.locator('#confirm').press('Enter')
        await expect(widget.locator('#status')).toContainText('Could not verify')
      }
      if (status !== '#inline-status') await expect(widget.locator(status)).toHaveCSS('color', danger)
      expect(await widget.locator('body').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
    })
  }
}

test.describe('SociusFit Today’s training session', () => {
  test.use({ isMobile: true, hasTouch: true })

  test('WHOOP follows the accepted session and keeps saved recovery through disclosure and refresh', async ({ page }) => {
    const saved = toolResults.open_socius_today
    let recoveryScore = saved.today.recovery.recoveryScore
    let reads = 0
    let compactReads = 0
    const widget = await openDashboard(page, request => {
      if (request.params?.name !== 'open_socius_today') return defaultHostResponse(request)
      reads += 1
      if (request.params.arguments?.whoopOnly) {
        compactReads += 1
        return { _meta: { today: { date, recovery: { ...saved.today.recovery, recoveryScore, recoveryUpdatedAt: readAt } } } }
      }
      return { _meta: { ...saved, today: {
        ...saved.today,
        workoutRecoveryKey: 'displayed-workout',
        recovery: {
          ...saved.today.recovery, recoveryScore, recoveryUpdatedAt: readAt,
          sessionEffort: { status: 'timing_unverified', rpe: 7 },
        },
      } } }
    })

    const session = widget.locator('#schedule-card')
    const sessionSummary = widget.locator('#accepted-plan-details > summary')
    const whoop = widget.locator('#whoop-panel')
    const whoopSummary = widget.locator('#whoop-panel > summary')
    const details = whoop.locator('#whoop-details')
    const score = whoop.locator('#recovery-percent')
    await expect(sessionSummary).toBeVisible()
    const sessionStyle = await session.evaluate(element => {
      const style = getComputedStyle(element)
      return { accent: style.borderTopColor, thickness: style.borderTopWidth, radius: style.borderTopLeftRadius }
    })
    expect(Number.parseFloat(sessionStyle.thickness)).toBeGreaterThan(1)
    await expect(whoop).toHaveCSS('border-top-width', '1px')
    await expect(whoop).toHaveCSS('border-top-left-radius', sessionStyle.radius)
    expect((await whoopSummary.boundingBox())?.height).toBeGreaterThanOrEqual(44)

    await expect(whoop).toHaveJSProperty('open', true)
    await expect(whoop.locator('#sleep-score-value')).toHaveText('79%')
    await expect(score).toHaveText('36%')
    await expect(whoop.locator('#strain-score-value')).toHaveText('0.5')
    await sessionSummary.press('Enter')
    await expect(widget.getByText('155 lb · 3, 4, 5, 6, 7 reps')).toBeVisible()
    await sessionSummary.press('Enter')
    await whoopSummary.press('Space')
    await expect(whoop).toHaveJSProperty('open', false)
    await expect(score).toBeHidden()
    await whoopSummary.tap()
    await expect(score).toBeVisible()
    await expect(widget.locator('#accepted-plan-details')).toHaveJSProperty('open', false)

    await details.locator('summary').press('Enter')
    await expect(details.getByText('Session RPE', { exact: true })).toBeVisible()
    await expect(details.getByText('7 / 10', { exact: true })).toBeVisible()
    await expect(details.locator('time')).toHaveAttribute('datetime', readAt)
    await whoopSummary.press('Enter')
    await expect(whoop).toHaveJSProperty('open', false)

    recoveryScore = 64
    await page.clock.runFor(30_100)
    await widget.locator('html').evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(score).toHaveText('64%')
    await expect(whoop).toHaveJSProperty('open', false)
    expect(reads).toBe(2)
    await whoopSummary.tap()
    await expect(score).toBeVisible()
    await expect(details.getByText('7 / 10', { exact: true })).toBeVisible()

    recoveryScore = 68
    const checkWhoop = whoop.getByRole('button', { name: 'Check for saved updates' })
    await checkWhoop.tap()
    await expect(score).toHaveText('68%')
    await expect(whoop.getByRole('status')).toHaveText('Showing updated WHOOP readings.')
    await expect(details.getByText('7 / 10', { exact: true })).toBeVisible()
    expect(compactReads).toBe(1)

    await checkWhoop.tap()
    await expect(whoop.getByRole('status')).toHaveText('Your last check found no new saved WHOOP readings.')
    await expect(whoop.getByText('Sync Now', { exact: true })).toBeVisible()
    expect(compactReads).toBe(2)
  })

  test('opens independently from the check-in and retains the saved draft through the local day', async ({ page }) => {
    const draft = {
      date, dayType: 'training', title: 'Controlled lower-body strength', objective: 'Build squat strength.',
      goal: 'Stronger lower body', weekReview: 'Two lower-body sessions are saved.',
      rationale: 'Practice the squat at a manageable dose.', checkInAdjustment: 'Leave three reps in reserve today.',
      warmUp: [{ activity: 'Bodyweight squat', dose: '2 sets × 8 reps', effort: 'Easy', rest: '30 seconds' }],
      mainWork: [{ activity: 'Front squat', dose: '3 sets × 5 reps', effort: 'RPE 7', rest: '2 minutes' }],
      supportingWork: [], cooldown: [], scaleWhen: 'Reps slow down.', stopWhen: 'Pain changes your technique.',
      sourceDates: ['2026-11-22'], historyComplete: true,
    }
    let currentDate = date
    let savedInChat = false
    const widget = await openDashboard(page, request => {
      if (request.params?.name !== 'open_socius_today') return defaultHostResponse(request)
      const saved = toolResults.open_socius_today
      const ready = savedInChat && currentDate === date
      const assessment = ready ? { status: 'saved', scale: '1-to-5',
        checkIn: { stress: 4, fatigue: 4, sleep: 4, soreness: 4, motivation: 4 } } : { status: 'missing' }
      return { _meta: { ...saved, today: { ...saved.today, date: currentDate, assessment,
        sessionDraftStatus: ready ? 'saved' : 'missing', sessionDraft: ready ? draft : undefined } } }
    })

    const checkIn = widget.locator('#check-in-panel')
    const session = widget.locator('#training-session')
    const sessionToggle = session.locator('summary').first()
    const heading = session.getByRole('heading', { name: draft.title })
    await expect(widget.locator('#schedule-title')).toHaveText('Bench press ladder')
    await expect(checkIn.getByRole('combobox')).toHaveCount(5)
    await expect(session).toBeHidden()
    await expect(checkIn).toHaveJSProperty('open', true)
    await expect(checkIn.getByLabel('Stress')).toHaveValue('')
    savedInChat = true
    await widget.getByRole('button', { name: 'Refresh Today' }).press('Enter')
    await expect(widget.locator('#check-in-status')).toHaveText('Check-in saved for today.')
    await expect(sessionToggle).toHaveText('Saved draft')
    await expect(session).toHaveJSProperty('open', false)
    await expect(checkIn).toHaveJSProperty('open', false)
    await checkIn.locator('summary').press('Enter')
    await expect(checkIn.getByLabel('Stress')).toHaveValue('4')
    await sessionToggle.press('Enter')
    await expect(heading).toBeVisible()
    await expect(session.getByText('3 sets × 5 reps')).toBeVisible()
    await expect(widget.locator('#schedule-title')).toHaveText('Bench press ladder')

    await page.reload()
    await expect(sessionToggle).toBeVisible()
    await expect(checkIn).toHaveJSProperty('open', false)
    await expect(session).toHaveJSProperty('open', false)

    currentDate = '2026-11-24'
    await page.clock.fastForward(12 * 60 * 60 * 1000 + 60_000)
    await expect(widget.locator('#today-date')).toHaveAttribute('datetime', currentDate)
    await expect(checkIn).toHaveJSProperty('open', true)
    await expect(checkIn.getByLabel('Stress')).toHaveValue('')
    await expect(session).toBeHidden()
    await expect(widget.locator('#check-in-answers')).toBeEmpty()
  })
})

async function overComposer(page: Page, locator: Locator) {
  const composer = await page.locator('#composer').boundingBox()
  const bounds = await locator.boundingBox()
  return Boolean(composer && bounds && bounds.y >= 0 && bounds.y + bounds.height <= composer.y)
}

async function tapInPlace(page: Page, locator: Locator) {
  const bounds = await locator.boundingBox()
  if (!bounds) throw new Error('The control has no position to tap')
  await page.touchscreen.tap(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
}

async function updateComposerInset(page: Page, bottom: number) {
  await page.locator('#composer').evaluate((composer, inset) => {
    composer.style.height = `${inset}px`
    document.querySelector('iframe')?.contentWindow?.postMessage({
      jsonrpc: '2.0',
      method: 'ui/notifications/host-context-changed',
      params: { safeAreaInsets: { top: 0, right: 0, bottom: inset, left: 0 } },
    }, '*')
  }, bottom)
}

for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
  test.describe(`SociusFit at ${viewport.width} × ${viewport.height}`, () => {
    test.use({ viewport, isMobile: true, hasTouch: true })

    for (const theme of ['light', 'dark']) {
      test('reads and refreshes the accepted session in ' + theme, async ({ page }, testInfo) => {
        let linked = false
        const widget = await openDashboard(page, request => {
          if (request.method === 'ui/initialize') return { hostContext: { ...hostContext, theme } }
          if (!linked || request.params?.name !== 'open_socius_today') return defaultHostResponse(request)
          const saved = toolResults.open_socius_today
          return { _meta: { ...saved, today: { ...saved.today, schedule: { ...saved.today.schedule, status: 'completed' },
            sessions: [{ ...saved.today.sessions[0], status: 'completed' }] } } }
        })
        const title = widget.locator('#schedule-title')
        await expect(title).toHaveText('Bench press ladder')
        const colors = theme === 'light'
          ? ['rgb(233, 238, 245)', 'rgb(255, 255, 255)', 'rgb(0, 23, 63)', 'rgb(81, 88, 99)', 'rgb(71, 99, 17)']
          : ['rgb(22, 25, 29)', 'rgb(34, 37, 42)', 'rgb(230, 236, 245)', 'rgb(170, 178, 191)', 'rgb(213, 245, 152)']
        await expect(widget.locator('body')).toHaveCSS('background-color', colors[0])
        await expect(widget.locator('#schedule-card')).toHaveCSS('background-color', colors[1])
        await expect(title).toHaveCSS('color', colors[2])
        await expect(widget.locator('#schedule-program')).toHaveCSS('color', colors[3])
        await expect(widget.locator('#schedule-label')).toHaveCSS('color', colors[4])
        expect(await overComposer(page, widget.locator('#schedule-next'))).toBe(true)
        await page.screenshot({ path: testInfo.outputPath('today-' + theme + '-' + viewport.width + '.png') })
        const details = widget.locator('#accepted-plan-details > summary')
        expect((await details.boundingBox())?.height).toBeGreaterThanOrEqual(44)
        await details.press('Enter')
        await expect(details).toHaveCSS('outline-style', 'solid')
        await expect(widget.locator('#sessions')).toContainText('155 lb')
        await details.press('Space')
        linked = true
        await widget.locator('#today-refresh').press('Enter')
        await expect(title).toHaveText('Completed · workout linked')
        await expect(widget.locator('#schedule-next')).toContainText('monthly training review')
        expect(await widget.locator('#dashboard-scroll').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      })
    }

    test('keeps all three view buttons in one row inside mobile safe areas', async ({ page }) => {
      const widget = await openDashboard(page, request => request.method === 'ui/initialize'
        ? { hostContext: { ...hostContext, safeAreaInsets: { left: 32, right: 32 } } }
        : defaultHostResponse(request))
      const navigation = widget.getByRole('navigation', { name: 'SociusFit views' })
      const buttons = navigation.getByRole('button')
      await expect(buttons).toHaveText(['Today', 'History', 'Nutrition'])
      // A wider fallback font can make Nutrition wider than one third of the safe area.
      await buttons.last().evaluate(button => { button.style.letterSpacing = '.11em' })

      const { row, targets } = await navigation.evaluate(element => ({
        row: element.getBoundingClientRect().toJSON(),
        targets: Array.from(element.querySelectorAll('button'), button => {
          const label = button.ownerDocument.createRange()
          label.selectNodeContents(button)
          return {
            bounds: button.getBoundingClientRect().toJSON(),
            labelBounds: Array.from(label.getClientRects(), rect => rect.toJSON()),
          }
        }),
      }))
      for (const { bounds: target, labelBounds } of targets) {
        expect(target.top).toBe(targets[0].bounds.top)
        expect(target.left).toBeGreaterThanOrEqual(row.left)
        expect(target.right).toBeLessThanOrEqual(row.right)
        expect(target.width).toBeGreaterThanOrEqual(44)
        expect(target.height).toBeGreaterThanOrEqual(44)
        expect(labelBounds).toHaveLength(1)
        expect(labelBounds[0].left).toBeGreaterThanOrEqual(target.left)
        expect(labelBounds[0].right).toBeLessThanOrEqual(target.right)
      }
    })

    test('shows training progress above the workout list and fits long records on mobile', async ({ page }) => {
      let progressReads = 0
      const widget = await openDashboard(page, request => {
        if (request.params?.name === 'read_socius_training_progress') progressReads += 1
        return defaultHostResponse(request)
      })
      await widget.getByRole('button', { name: 'History', exact: true }).tap()
      const card = widget.locator('#training-progress')
      const summary = card.locator('summary')
      await expect(card).toHaveJSProperty('open', false)
      await expect.poll(() => overComposer(page, summary)).toBe(true)
      expect(progressReads).toBe(0)
      expect((await summary.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      await summary.tap()
      await expect(card.getByRole('heading', { name: 'Training summary' })).toBeVisible()
      await expect(card.locator('#progress-month-workouts')).toHaveText('7')
      await expect(card.locator('#progress-all-workouts')).toHaveText('40')
      await expect(card.getByText('3 improvements this month')).toBeVisible()
      await expect(card.getByText('62.5 lbs')).toBeVisible()
      expect(progressReads).toBe(1)
      const fitsViewport = await widget.locator('#dashboard-scroll').evaluate(scroll => scroll.scrollWidth <= scroll.clientWidth)
      expect(fitsViewport).toBe(true)
      await summary.press('Enter')
      await expect(card).toHaveJSProperty('open', false)
    })

    test('scans Today nutrition, expands a meal and switches to Week on mobile', async ({ page }) => {
      const messages: string[] = []
      const widget = await openDashboard(page, request => {
        if (request.method === 'ui/initialize') return { hostContext, hostCapabilities: { message: { text: {} } } }
        if (request.method === 'ui/message') {
          messages.push(request.params?.content?.[0]?.text ?? '')
          return {}
        }
        return defaultHostResponse(request)
      })
      await widget.getByRole('navigation', { name: 'SociusFit views' }).getByRole('button', { name: 'Nutrition' }).tap()
      const nav = widget.getByRole('navigation', { name: 'Nutrition views' })
      const log = widget.getByRole('button', { name: 'Log meal' })
      await expect(nav.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'true')
      expect(await overComposer(page, log)).toBe(true)
      expect((await log.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      await log.tap()
      await expect(widget.locator('#nutrition-log-feedback')).toContainText('send a photo or description')
      expect(messages).toHaveLength(1)
      expect(messages[0]).toContain('Ask me to share a photo or description')
      const progress = widget.locator('#nutrition-progress')
      await expect(progress).toContainText('887 kcal / 2,090 kcal')
      await expect(progress).toContainText('1,203 kcal left')
      const meal = widget.locator('#nutrition-meal-list details').first()
      const mealSummary = meal.locator('summary')
      await expect(mealSummary).toContainText('Breakfast')
      await expect(mealSummary).toContainText('420 kcal · 31 g protein')
      await expect(meal.getByText('Scrambled eggs · 2 large')).toBeHidden()
      await mealSummary.tap()
      await expect(meal.getByText('Scrambled eggs · 2 large')).toBeVisible()
      expect(await widget.locator('#dashboard-scroll').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)

      const week = widget.locator('#nutrition-week')
      await nav.getByRole('button', { name: 'Week' }).tap()
      await expect(progress).toBeHidden()
      await expect(week.getByText('1 of 1 day with saved meals.')).toBeVisible()
      await expect(week.getByLabel('Protein week-to-date progress')).toHaveAttribute('aria-valuetext', /43\.9%/)
      await nav.getByRole('button', { name: 'Today' }).tap()
      await expect(week).toBeHidden()
      await expect(meal.getByText('Scrambled eggs · 2 large')).toBeVisible()
    })

    test('compares weekly intake and burn, then switches the dated body charts to 90 days', async ({ page }) => {
      const requests: HostRequest['params'][] = []
      const widget = await openDashboard(page, request => {
        if (request.params?.name !== 'get_nutrition_trends') return defaultHostResponse(request)
        requests.push(request.params)
        const days = request.params.arguments?.days ?? 30
        return { _meta: { nutritionCharts: {
          weeks: [
            { start: '2026-11-16', end: '2026-11-22', intake: 14420, loggedDays: 7, burn: 15670, cycles: 7,
              comparison: { matched: 1, intake: 1820, burn: 1670, net: 150 } },
            { start: date, end: date, intake: 887, loggedDays: 1, intakePartial: true, partialWeek: true,
              burn: null, cycles: 0, burnPartial: true },
          ],
          measurements: [
            { date: '2026-11-09', weightKg: 84, bodyFatPercent: 19 },
            { date, weightKg: 82, bodyFatPercent: days === 30 ? 18.5 : null },
          ],
        } }, structuredContent: {
          window: { days, timezone: 'America/Chicago', startDate: days === 30 ? '2026-10-25' : '2026-08-26', endDate: date },
          calories: { averageLoggedCalories: 1920, loggedDays: 10, elapsedDays: days - 1,
            noRecordDays: days - 13, partialDays: 1, unavailableDays: 1 },
          composition: { measuredDays: 2, weightChangeKg: -2, bodyFatChangePoints: days === 30 ? -0.5 : null,
            first: { measuredOn: '2026-11-09' }, latest: { measuredOn: '2026-11-23' } },
          whoopEnergy: { observedCycles: 8, scoredClosedCycles: 6 },
          coverage: { meals: { unknownEatingTimeRows: 4, returnedRows: 10, retrievalComplete: true }, composition: { status: 'available' }, whoop: { cyclesWithTimedLoggedIntake: 2 } },
        } }
      })
      await widget.getByRole('navigation', { name: 'SociusFit views' }).getByRole('button', { name: 'Nutrition' }).tap()
      const nav = widget.getByRole('navigation', { name: 'Nutrition views' })
      const trends = widget.locator('#nutrition-trends')
      await expect(trends).toBeHidden()
      expect(requests).toHaveLength(0)
      await nav.getByRole('button', { name: 'Trends' }).tap()
      await expect(trends.locator('.trend-band')).toHaveCount(0)
      await expect(trends.locator('.trend-tick span')).toHaveText(['0', '500', '1k', '1.5k', '2k'])
      const ratios = await trends.locator('.trend-column').first().evaluate(el =>
        [...el.querySelectorAll('span')].map(mark => mark.getBoundingClientRect().height / el.getBoundingClientRect().height))
      expect(ratios[0]).toBeCloseTo(1820 / 2000, 2)
      expect(ratios[1]).toBeCloseTo(1670 / 2000, 2)
      expect(await trends.locator('.trend-tick span').evaluateAll(labels =>
        labels.every(label => label.clientHeight <= parseFloat(getComputedStyle(label).lineHeight) + 1))).toBe(true)
      await expect(trends.locator('#trend-net')).toHaveText('Difference unavailable')
      await expect(trends.locator('#trend-burn')).toHaveText('—')
      await expect(trends.locator('#trend-intake')).toHaveText('—')
      await expect(trends.locator('.trend-column.selected .intake.partial')).toHaveCount(1)
      await trends.getByRole('button', { name: 'Previous week' }).tap()
      await expect(trends.locator('#trend-intake')).toHaveText('1,820')
      await expect(trends.locator('#trend-burn')).toHaveText('1,670')
      await expect(trends.locator('#trend-net')).toContainText('+150 kcal')
      await expect(trends.locator('#trend-logs')).toContainText('1 of 7')
      await expect(trends.locator('#trend-week')).toHaveText('Nov 16 – Nov 22')
      await expect(trends.locator('#trend-weight strong')).toHaveText('180.78 lb')
      await expect(trends.locator('#trend-fat strong')).toHaveText('18.5%')
      await expect(trends.locator('#nutrition-trends-facts')).toBeHidden()
      expect(await widget.locator('#dashboard-scroll').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await trends.getByText('Data and coverage').tap()
      await expect(trends.getByText('10 of 29 completed days', { exact: false })).toBeVisible()
      await expect(trends.getByText('6 scored, closed cycles', { exact: false })).toBeVisible()
      await expect(trends.getByText('4 of 10 retrieved meals lack a verified eating time.')).toBeVisible()
      await expect(trends.getByText(/cannot confirm a deficit/)).toBeVisible()
      await trends.getByText('History · 30 days').tap()
      await trends.getByRole('button', { name: '90 days' }).tap()
      await expect(trends.locator('#trend-fat .trend-point')).toHaveCount(1)
      await expect(trends.getByText('10 of 89 completed days', { exact: false })).toBeVisible()
      await expect(trends.getByText(/lb from .* to/)).toBeVisible()
      await expect(trends.getByText(/body-fat percentage points/)).toHaveCount(0)
      expect(requests.map(item => item?.arguments)).toEqual([30, 90].map(days => ({ days, timezone: 'America/Chicago' })))
      await nav.getByRole('button', { name: 'Today' }).press('Enter')
      await expect(trends).toBeHidden()
    })

    test('collapses saved measurements and WHOOP cycle burn together and preserves state through refresh', async ({ page }) => {
      let reads = 0
      const pair = {
        startAt: '2026-11-22T11:00:00Z', endAt: '2026-11-23T11:00:00Z',
        providerUpdatedAt: '2026-11-23T12:00:00Z', estimatedKcal: 1981,
        loggedIntake: { status: 'available', kcal: 1600, mealCount: 3 },
      }
      const week = Array.from({ length: 6 }, (_, index) => ({
        ...pair, startAt: new Date(Date.UTC(2026, 10, 17 + index, 11)).toISOString(),
        endAt: new Date(Date.UTC(2026, 10, 18 + index, 11)).toISOString(),
      }))
      const widget = await openDashboard(page, request => {
        if (request.params?.name !== 'read_socius_nutrition') return defaultHostResponse(request)
        reads++
        return { _meta: { nutrition: {
          ...toolResults.read_socius_nutrition.nutrition,
          cycleReview: {
            latest: reads === 2 ? { ...pair, estimatedKcal: 2000,
              loggedIntake: { status: 'partial', kcal: 1450, mealCount: 2 } } : pair,
            week: reads === 3 ? week : null,
          },
          weightTrend: reads === 3 ? { startDate: '2026-11-01', endDate: '2026-11-22', changeKg: -2 } : null,
          measurement: reads === 2
            ? { status: 'available', measuredOn: '2026-11-22', weightKg: null, bodyFatPercent: 18.95 }
            : { status: 'available', measuredOn: '2026-11-22', weightKg: 84.82, bodyFatPercent: 18.95 },
          whoopCycle: reads === 1
            ? { status: 'closed', startAt: '2026-11-22T11:00:00Z', endAt: '2026-11-23T11:00:00Z',
              providerUpdatedAt: '2026-11-23T12:00:00Z', estimatedKcal: 1981, stale: false }
            : { status: 'open_at_update', startAt: '2026-11-23T11:00:00Z', endAt: null,
              providerUpdatedAt: '2026-11-23T14:00:00Z', estimatedKcal: 0, stale: false },
        } } }
      })
      await widget.getByRole('navigation', { name: 'SociusFit views' }).getByRole('button', { name: 'Nutrition' }).tap()
      await widget.getByRole('navigation', { name: 'Nutrition views' }).getByRole('button', { name: 'Trends' }).tap()
      const savedCard = widget.locator('#nutrition-saved-signals')
      const summary = widget.locator('#nutrition-saved-signals > summary')
      const body = widget.getByRole('region', { name: 'Latest saved body composition' })
      const whoop = widget.getByRole('region', { name: 'WHOOP estimated calories burned' })
      await expect(summary).toBeVisible({ timeout: 3_000 })
      await expect(summary).toHaveText('Body composition and WHOOP')
      await expect(savedCard).toHaveJSProperty('open', false)
      await summary.tap()
      await widget.locator('#nutrition-review > summary').tap()
      expect((await summary.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      await expect(body.locator('#nutrition-measurement-values')).toHaveText('187 lb weight · 18.95% body fat', { timeout: 3_000 })
      await expect(widget.getByRole('heading', { name: 'End-of-day review' })).toBeVisible({ timeout: 3_000 })
      const review = widget.getByRole('region', { name: 'End-of-day review' })
      await expect(review.locator('#nutrition-review-today')).toHaveText('Today, you logged 887 kcal.')
      await expect(review.locator('#nutrition-pair-intake')).toHaveText('1,600 kcal')
      await expect(review.locator('#nutrition-pair-burn')).toHaveText('1,981 kcal')
      await expect(review.locator('#nutrition-pair-window')).toContainText(/Nov 22.*Nov 23/)
      await expect(review.locator('#nutrition-pair-coverage')).toContainText('Unlogged intake is unknown.')
      await expect(body.getByText(/Self-reported.*Nov 22/)).toBeVisible()
      await expect(whoop.getByText('1,981 kcal', { exact: true })).toBeVisible()
      await expect(whoop.getByText(/Cycle started .* Ended/)).toBeVisible()
      await expect(widget.locator('#nutrition-progress')).toContainText('887 kcal / 2,090 kcal')
      await expect(widget.locator('#nutrition-week')).toBeHidden()
      expect(await widget.locator('#dashboard-scroll').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)

      await summary.tap()
      await expect(savedCard).toHaveJSProperty('open', false)
      await expect(body).toBeHidden()
      await expect(whoop).toBeHidden()
      await widget.getByRole('button', { name: 'Refresh totals' }).tap()
      await expect(widget.getByText('Nutrition totals refreshed.')).toBeVisible()
      await expect(savedCard).toHaveJSProperty('open', false)
      await expect(body).toBeHidden()
      await expect(whoop).toBeHidden()
      await summary.press('Enter')
      await expect(savedCard).toHaveJSProperty('open', true)
      await expect(body.getByText('Saved body composition is unavailable.')).toBeVisible()
      await expect(body.locator('#nutrition-measurement-values')).toHaveText('Saved body composition is unavailable.')
      await expect(whoop.getByText('0 kcal so far', { exact: true })).toBeVisible()
      await expect(whoop.getByText(/Open at last update/)).toBeVisible()
      await expect(review.locator('#nutrition-review-pending')).toContainText('The latest saved WHOOP cycle was open at its last update.')
      await expect(review.locator('#nutrition-pair-intake')).toHaveText('1,450 kcal subtotal')
      await expect(review.locator('#nutrition-pair-burn')).toHaveText('2,000 kcal')
      await expect(review.locator('#nutrition-pair-coverage')).toContainText('Some entries need review')
      await expect(widget.locator('#nutrition-week-cycle-pairs > li')).toHaveCount(0)
      await expect(widget.locator('#nutrition-progress')).toContainText('887 kcal / 2,090 kcal')
      expect(reads).toBe(2)

      await widget.getByRole('button', { name: 'Refresh totals' }).tap()
      await expect(widget.getByText('Nutrition totals refreshed.')).toBeVisible()
      await expect(savedCard).toHaveJSProperty('open', true)
      await expect(body.locator('#nutrition-measurement-values')).toHaveText('187 lb weight · 18.95% body fat')
      await expect(whoop.getByText('0 kcal so far', { exact: true })).toBeVisible()
      await expect(widget.locator('#nutrition-daily')).toBeHidden()
      await expect(widget.locator('#nutrition-week')).toBeHidden()
      expect(reads).toBe(3)
      await widget.locator('#nutrition-week-review > summary').tap()
      await expect(widget.locator('#nutrition-week-cycle-pairs > li')).toHaveCount(6)
      await expect(widget.locator('#nutrition-week-match-coverage')).toContainText('6 consecutive scored cycles')
      await expect(widget.locator('#nutrition-weight-trend')).toHaveText(/-4.41 lb.*Nov 1 to Nov 22/)
    })

    test('all dashboard tabs can scroll their last content above the chat composer', async ({ page }) => {
      const widget = await openDashboard(page)
      const viewSwitch = widget.getByRole('navigation', { name: 'SociusFit views' })
      const scrollDown = async (lastContent: Locator) => {
        expect(await overComposer(page, lastContent)).toBe(false)
        await page.mouse.move(viewport.width / 2, viewport.height / 2)
        await page.mouse.wheel(0, 1600)
        await expect.poll(() => overComposer(page, lastContent), { timeout: 2000 }).toBe(true)
      }

      await viewSwitch.getByRole('button', { name: 'Nutrition' }).tap()
      const refresh = widget.getByRole('button', { name: 'Refresh totals' })
      await expect(refresh).toBeEnabled()
      await expect(widget.getByRole('button', { name: 'Log meal' })).toBeVisible()
      if (viewport.width === 390) {
        await updateComposerInset(page, 224)
        await widget.getByRole('navigation', { name: 'Nutrition views' }).getByRole('button', { name: 'Trends' }).tap()
      }
      await scrollDown(refresh)
      await tapInPlace(page, refresh)
      await expect(widget.getByText('Nutrition totals refreshed.')).toBeVisible()

      const historyTab = viewSwitch.getByRole('button', { name: 'History', exact: true })
      await historyTab.tap()
      await expect(historyTab).toHaveAttribute('aria-pressed', 'true')
      await expect(widget.getByRole('heading', { name: 'History', exact: true })).toBeVisible()
      await expect(widget.locator('#activity-load')).toBeEmpty()
      const lastWorkoutDetail = widget.getByText(finalWorkoutDetail, { exact: true })
      const trainingHistory = widget.locator('#activity-card')
      const historySummary = widget.locator('#activity-card > summary')
      await expect(trainingHistory).toHaveJSProperty('open', true)
      const workoutDate = widget.getByLabel('Workout and meal date')
      await expect(workoutDate).toHaveValue(latestWorkoutDate)
      await expect(trainingHistory.locator('time')).toHaveAttribute('datetime', latestWorkoutDate)
      await expect(widget.getByRole('button', { name: /Previous day|Next day/ })).toHaveCount(0)
      await trainingHistory.locator('#activity-workouts summary').press('Enter')
      await expect(lastWorkoutDetail).toBeVisible()
      await historySummary.press('Enter')
      await expect(lastWorkoutDetail).toBeHidden()
      await workoutDate.fill('2026-11-21')
      await expect(trainingHistory).toHaveJSProperty('open', true)
      await expect(trainingHistory.locator('time')).toHaveAttribute('datetime', '2026-11-21')
      await trainingHistory.locator('#activity-workouts summary').press('Enter')
      await expect(lastWorkoutDetail).toBeVisible()
      await scrollDown(lastWorkoutDetail)

      await viewSwitch.getByRole('button', { name: 'Today' }).tap()
      const lastWorkout = widget.locator('#last-workout > summary')
      await expect(lastWorkout).toBeVisible()
      await scrollDown(lastWorkout)
      await tapInPlace(page, lastWorkout)
      await expect(widget.getByText('Front squat', { exact: true })).toBeVisible()
    })
  })
}

// Exercise the production projection in a sandboxed widget with no account or network reads.
function chartResponse(request: HostRequest, timed = true) {
  if (request.params?.name !== 'get_nutrition_trends') return defaultHostResponse(request)
  const days = request.params.arguments?.days === 90 ? 90 : 30
  const timezone = 'America/Chicago'
  const window = trendsWindow({ days, timezone }, readAt)
  const since = (n: number) => new Date(Date.parse(readAt) - n * 86400000).toISOString()
  const mealSources = window.dates.flatMap((date, i) => [0, 1].map(j => ({
    date, entityId: date + j, revision: 1, needsReview: false, estimated: j === 1,
    calories: j ? 400 : 1600 + 10 * ((days - 1 - i) % 7), eatenAt: timed ? since(days - 1 - i) : null, storedAt: since(days - 1 - i), savedAt: null,
  })))
  const cycles = window.dates.map((_, i) => {
    const n = days - 1 - i
    return { cycleId: String(i + 1), providerOffset: '-06:00', startAt: since(n), endAt: n ? since(n - 1) : null,
      status: n ? 'closed' as const : 'open_at_update' as const, estimatedKcal: 2400 + n,
      providerUpdatedAt: n ? since(n - 1) : since(0), kilojoules: (2400 + n) * 4.184 }
  })
  const entries = [8, 5, 3, 0].map((n, i) => ({ id: String(n), createdAt: since(n),
    measuredOn: window.dates[days - n - 1], weightKg: 84 - .4 * i, bodyFatPercent: 18 - .2 * i }))
  const cycleMatches = pairNutritionCycles({ source: 'WHOOP', status: 'available', cycles,
    windowStartAt: window.startUtc, windowEndAt: window.endUtcExclusive, observedCycles: days,
    scoredClosedCycles: days - 1, deviceCoverage: 'unknown', intakeAlignment: 'unverified' },
  { rows: mealSources, complete: true, count: mealSources.length, latestSavedChangeAt: null }, timezone)
  const nutritionCharts = nutritionChartData({ window, readAt, cycleMatches, entries,
    mealSources: mealSources.map(m => ({ ...m, estimated: m.estimated ? true as const : undefined })),
    days: buildNutritionDays(window.dates, mealSources, true), whoopEnergy: { status: 'available', cycles },
  }, date)
  return { _meta: { nutritionCharts }, structuredContent: {
    window: { days, timezone, startDate: window.dates[0], endDate: date },
    calories: { averageLoggedCalories: null, loggedDays: 0, elapsedDays: days - 1,
      noRecordDays: 0, partialDays: days - 1, unavailableDays: 0 },
    composition: { measuredDays: entries.length, weightChangeKg: null },
    whoopEnergy: { observedCycles: days, scoredClosedCycles: days - 1 },
    coverage: { meals: { unknownEatingTimeRows: timed ? 0 : 2 * days, returnedRows: 2 * days, retrievalComplete: true },
      composition: { status: 'available' }, whoop: { cyclesWithTimedLoggedIntake: 0 } },
  } }
}

for (const width of [320, 390, 1024]) {
  test.describe('Daily Nutrition at ' + width, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: width < 500, hasTouch: width < 500 })
    test('keeps calendar-only meals separate from burn and explains how to match them', async ({ page }, info) => {
      const widget = await openDashboard(page, request => request.method === 'ui/initialize'
        ? { hostContext: { ...hostContext, theme: width === 320 ? 'dark' : 'light' } } : chartResponse(request, false))
      await widget.getByRole('button', { name: 'Nutrition', exact: true }).click()
      await widget.getByRole('navigation', { name: 'Nutrition views' }).getByRole('button', { name: 'Trends' }).click()
      await widget.getByRole('button', { name: 'Previous week' }).click()
      await expect(widget.locator('#trend-net')).toHaveText('Difference unavailable')
      await expect(widget.locator('#trend-logs')).toHaveText('0 of 7 matched')
      await expect(widget.locator('#trend-intake')).toHaveText('—')
      await expect(widget.locator('#trend-burn')).toHaveText('16,828')
      await expect(widget.locator('#trend-cycles')).toHaveText('Burn only')
      await expect(widget.locator('#trend-review')).toContainText('eating time')
      await expect(widget.locator('.trend-column.selected .intake')).toBeHidden()
      await expect(widget.getByRole('button', { name: '90 days' })).toBeHidden()
      await widget.locator('#trend-title').evaluate(el => el.scrollIntoView({ block: 'start' }))
      await page.screenshot({ path: info.outputPath('unmatched.png') })
      await widget.getByText('WHOOP cycle details').click()
      await expect(widget.locator('#trend-intervals')).toContainText('Separate calendar log · 14,210 kcal')
      await expect(widget.locator('#trend-intervals')).toContainText('No verified intake match')
    })
    test('inspects either bar and keeps a selected date through navigation and period changes', async ({ page }, info) => {
      const widget = await openDashboard(page, chartResponse)
      await widget.getByRole('button', { name: 'Nutrition', exact: true }).click()
      await widget.getByRole('navigation', { name: 'Nutrition views' }).getByRole('button', { name: 'Trends' }).click()
      const plot = widget.getByRole('slider', { name: /calories/ })
      const label = widget.locator('#trend-week')
      const callout = widget.locator('#trend-label')
      await expect(callout).toBeHidden()
      await expect(plot).toHaveAttribute('aria-label', /Weekly/)
      await widget.getByRole('button', { name: 'Daily', exact: true }).click()
      await expect(plot).toHaveAttribute('aria-valuemax', '30')
      await expect(label).toHaveText('Mon, Nov 23')
      await expect(widget.locator('#trend-burn')).toHaveText('—')
      await expect(widget.locator('#trend-cycles')).toHaveText('Open cycle')
      await expect(callout).toHaveText('In — · Out —')
      await expect(widget.locator('#trend-net')).toHaveText('Difference unavailable')
      await expect(widget.locator('#trend-freshness')).toContainText('WHOOP updated')
      await expect(widget.locator('#trend-weight strong')).toBeVisible()
      const cols = plot.locator('.trend-column')
      for (const [n, bar] of [[1, 'intake'], [2, 'burn']] as const) {
        const mark = cols.nth(29 - n).locator('.' + bar)
        if (width < 500) await mark.tap()
        else await mark.hover()
        await expect(label).toHaveText(n === 1 ? 'Sun, Nov 22' : 'Sat, Nov 21')
        await expect(widget.locator('#trend-intake')).toHaveText('2,0' + n + '0')
        await expect(widget.locator('#trend-burn')).toHaveText('2,40' + n)
        await expect(callout).toHaveText('In 2,0' + n + '0 · Out 2,40' + n)
        expect(await callout.evaluate(el => {
          const box = el.getBoundingClientRect(), scale = el.parentElement!.getBoundingClientRect()
          const column = el.parentElement!.querySelector('.selected')!.getBoundingClientRect()
          return box.left >= scale.left - 1 && box.right <= scale.right + 1 &&
            box.left < column.right && box.right > column.left && box.bottom <= column.top
        })).toBe(true)
      }
      await plot.press('ArrowRight')
      await expect(plot).toHaveAttribute('aria-valuetext', /Nov 22.*2,010.*2,401/)
      await widget.getByText('WHOOP cycle details').click()
      await expect(widget.locator('#trend-intervals')).toContainText('2,010 kcal timed, reviewed intake')
      await expect(widget.locator('#trend-intervals')).toContainText('Includes 400 kcal estimated')
      await expect(widget.locator('#trend-net')).toContainText('-391 kcal')
      await widget.getByText('WHOOP cycle details').click()
      await widget.getByText('History · 30 days').click()
      await widget.getByRole('button', { name: '90 days' }).click()
      await expect(plot).toHaveAttribute('aria-valuemax', '90')
      await expect(plot).toHaveAttribute('aria-valuetext', /Nov 22.*2,010.*2,401/)
      await plot.press('Home')
      await expect(label).toHaveText('Wed, Aug 26')
      await expect(callout).toHaveText('In 2,050 · Out 2,489')
      await plot.evaluate(el => { el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2 + 2 })
      await expect(label).toHaveText('Sat, Oct 10')
      await expect(callout).toHaveText('In 2,020 · Out 2,444')
      await plot.evaluate(el => { el.scrollLeft = el.scrollWidth })
      await expect(label).toHaveText('Mon, Nov 23')
      await plot.press('ArrowLeft')
      await expect(label).toHaveText('Sun, Nov 22')
      await widget.getByRole('button', { name: 'Weekly', exact: true }).click()
      await expect(label).toHaveText('Nov 16 – Nov 22')
      await expect(callout).toBeHidden()
      await expect(widget.locator('#trend-logs')).toContainText('7 of 7')
      await expect(widget.locator('#trend-burn')).toHaveText('16,828')
      await expect(widget.locator('#trend-net')).toContainText('-2,618 kcal')
      await widget.locator('#trend-modes').evaluate(el => el.scrollIntoView({ block: 'start' }))
      await page.screenshot({ path: info.outputPath('matched.png') })
      await expect(widget.locator('#trend-intake')).toHaveText('14,210')
      expect(await widget.locator('#dashboard-scroll').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    })
  })
}
