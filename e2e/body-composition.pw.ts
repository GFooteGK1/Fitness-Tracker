import { expect, test, type Page, type Route } from '@playwright/test'

const origin = 'http://127.0.0.1:3010'
const supabase = 'https://placeholder.supabase.co'
const owner = '99999999-9999-4999-8999-999999999999'
const email = 'composition-browser@test.invalid'
const timezone = 'America/Chicago'
const token = [Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
  Buffer.from(JSON.stringify({ sub: owner, aud: 'authenticated', role: 'authenticated', email, exp: 4102444800 })).toString('base64url'), 'signature'].join('.')
const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

type Measurement = { measuredOn: string; weightKg: number; bodyFatPercent: number }
type Entry = Measurement & { id: string; createdAt: string }
type Submission = Measurement & { id: string; timezone: string; expected?: Measurement }
type CalorieDay = { calories: number | null; status: 'logged' | 'no_records' | 'partial' | 'unavailable' }

const recordedDays: Record<string, CalorieDay> = {
  '2026-12-03': { calories: 1900, status: 'logged' },
  '2026-12-05': { calories: null, status: 'partial' },
  '2026-12-06': { calories: 2100, status: 'logged' },
  '2026-12-07': { calories: null, status: 'unavailable' },
}

function daysEndingOn(end: string, length: number) {
  const lastDay = Date.parse(`${end}T00:00:00Z`)
  return Array.from({ length }, (_, index) => {
    const date = new Date(lastDay + (index - length + 1) * 86_400_000).toISOString().slice(0, 10)
    return { date, ...(recordedDays[date] ?? { calories: null, status: 'no_records' }) }
  })
}

async function installNutritionFixture(page: Page, firstCreateResponse?: (route: Route, entry: Entry) => Promise<void>) {
  const entries: Entry[] = []
  const writes: Array<{ method: string; payload: Submission }> = []
  const reads: Array<{ days: string | null; endDate: string | null; timezone: string | null }> = []
  const unrelatedWrites: string[] = []
  const profile = {
    user_id: owner, fitness_goals: ['Strength'], activity_level: 'moderately_active',
    body_metrics: { age: 40, height_cm: 180, weight_kg: 95 },
    preferences: { units: 'metric', notifications: true, privacy_level: 'private' }, medical_conditions: [],
  }
  const dailyTargets = { userId: owner, targetProtein: 150, targetCarbs: 225, targetFat: 70,
    targetCalories: 2150, tolerancePct: 5, updatedAt: '2026-12-01T12:00:00Z' }

  await page.setViewportSize({ width: 320, height: 844 })
  await page.clock.setFixedTime(new Date('2026-12-08T05:30:00Z')) // December 7 in the browser's Chicago timezone.
  await page.context().addCookies([{ name: 'sb-placeholder-auth-token',
    value: encodeURIComponent(JSON.stringify([token, 'local-refresh-token', null, null, null])), url: origin, sameSite: 'Lax' }])
  await page.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    if (url.origin === origin && !url.pathname.startsWith('/api/')) return route.continue()
    if (url.origin === supabase) {
      if (url.pathname === '/auth/v1/user') return json(route, { id: owner, aud: 'authenticated', role: 'authenticated', email })
      if (url.pathname === '/rest/v1/user_profiles' && method === 'GET') return json(route, profile)
      if (url.pathname === '/rest/v1/user_profiles') unrelatedWrites.push(`Profile ${method}`)
      return json(route, [])
    }
    if (url.origin !== origin) return route.abort('blockedbyclient')
    if (url.pathname === '/api/body-composition') {
      expect(request.headers()['x-expected-user-id']).toBe(owner)
      if (method === 'GET') {
        const read = { days: url.searchParams.get('days'), endDate: url.searchParams.get('endDate'), timezone: url.searchParams.get('timezone') }
        reads.push(read)
        expect(read.timezone).toBe(timezone)
        expect(read.days).toMatch(/^(30|90)$/)
        expect(read.endDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
        const days = daysEndingOn(read.endDate!, Number(read.days))
        const dates = new Set(days.map(day => day.date))
        return json(route, { entries: entries.filter(entry => dates.has(entry.measuredOn)), days,
          target: { status: 'available', calories: dailyTargets.targetCalories, tolerancePct: dailyTargets.tolerancePct },
          whoopEnergy: {
            source: 'WHOOP', status: 'available', observedCycles: 3, scoredClosedCycles: 1,
            cycles: [
              { cycleId: '101', startAt: '2026-12-05T10:00:00Z', endAt: '2026-12-06T10:00:00Z', status: 'closed', estimatedKcal: 1981 },
              { cycleId: '102', startAt: '2026-12-06T10:00:00Z', endAt: '2026-12-07T10:00:00Z', status: 'missing_energy', estimatedKcal: null },
              { cycleId: '103', startAt: '2026-12-07T10:00:00Z', endAt: null, providerUpdatedAt: '2026-12-07T20:00:00Z', status: 'open_at_update', estimatedKcal: 1520 },
            ],
          },
        })
      }
      expect(['POST', 'PATCH']).toContain(method)
      const payload: Submission = request.postDataJSON()
      expect(payload.id).toMatch(/^[\da-f-]{36}$/i)
      writes.push({ method, payload })
      const existing = entries.findIndex(entry => entry.id === payload.id)
      if (method === 'PATCH') {
        expect(existing).toBeGreaterThanOrEqual(0)
        const { measuredOn, weightKg, bodyFatPercent } = entries[existing]
        expect(payload.expected).toEqual({ measuredOn, weightKg, bodyFatPercent })
      } else if (existing >= 0) {
        expect(firstCreateResponse).toBeDefined()
        expect(payload).toEqual(writes[0].payload)
        return json(route, { entry: entries[existing] })
      }
      const entry = { id: payload.id,
        measuredOn: payload.measuredOn, weightKg: payload.weightKg, bodyFatPercent: payload.bodyFatPercent,
        createdAt: existing >= 0 ? entries[existing].createdAt : '2026-12-08T05:30:00Z' }
      if (method === 'PATCH') entries[existing] = entry
      else entries.push(entry)
      if (firstCreateResponse && writes.length === 1) return firstCreateResponse(route, entry)
      return json(route, { entry }, method === 'POST' ? 201 : 200)
    }
    if (url.pathname === '/api/profile' && method === 'GET') return json(route, { profile })
    if (url.pathname === '/api/targets' && method === 'GET') return json(route, dailyTargets)
    if (url.pathname === '/api/profile' || url.pathname === '/api/targets') unrelatedWrites.push(`${url.pathname} ${method}`)
    if (url.pathname === '/api/meals/daily') return json(route, { meals: [], dailyTotals: { protein: 0, carbs: 0, fat: 0, calories: 0 } })
    if (url.pathname === '/api/capture/drafts') return json(route, { userId: owner, drafts: [] })
    if (url.pathname === '/api/recommendations/refresh') return json(route, { status: 'disabled', recommendations: [], refreshState: null })
    return route.abort('blockedbyclient')
  })
  return { entries, writes, reads, unrelatedWrites, profile }
}

test('Nutrition saves dated weigh-ins, reads them back and preserves calorie coverage gaps', async ({ page }) => {
  const { entries, writes, reads, unrelatedWrites, profile } = await installNutritionFixture(page)
  await page.goto('/food-progress')
  const start = page.getByRole('button', { name: 'Log weigh-in', exact: true })
    .or(page.getByRole('link', { name: 'Log weigh-in', exact: true }))
  await expect(start).toHaveCount(1)
  expect((await start.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await start.click()
  await expect(page.getByRole('heading', { name: 'Body composition and nutrition', exact: true })).toBeVisible()
  await expect(page.getByLabel('Period end', { exact: true })).toHaveValue('2026-12-07')
  const weight = page.getByLabel('Weight (kg)', { exact: true })
  const bodyFat = page.getByLabel('Body fat (%)', { exact: true })
  const date = page.getByLabel('Weigh-in date', { exact: true })
  const save = page.getByRole('button', { name: 'Save weigh-in', exact: true })
  const history = page.getByRole('region', { name: 'Weigh-in history', exact: true })
  const readout = (name: string) => page.getByText(name, { exact: true }).locator('xpath=following-sibling::dd[1]')
  await expect(history.getByRole('listitem')).toHaveCount(0)

  await date.fill('2026-12-04')
  await weight.fill('80.2')
  await bodyFat.fill('20.2')
  await save.click()
  await expect(page.getByRole('status').filter({ hasText: 'Weigh-in saved.' })).toBeVisible()
  expect(writes[0]).toMatchObject({ method: 'POST', payload: { measuredOn: '2026-12-04', weightKg: 80.2, bodyFatPercent: 20.2, timezone } })
  await expect(history.getByRole('listitem').filter({ hasText: '80.2 kg' })).toContainText('20.2%')
  await expect(history.getByRole('listitem').filter({ hasText: '80.2 kg' })).toContainText('No meals logged')

  await start.click()
  await date.fill('2026-12-06')
  await weight.fill('79.8')
  await bodyFat.fill('19.7')
  await save.click()
  await expect(history.getByRole('listitem')).toHaveCount(2)
  expect(writes[1]).toMatchObject({ method: 'POST', payload: { measuredOn: '2026-12-06', weightKg: 79.8, bodyFatPercent: 19.7, timezone } })

  await page.reload()
  await page.getByRole('button', { name: 'Trends', exact: true }).click()
  const newer = history.getByRole('listitem').filter({ hasText: '79.8 kg' })
  await expect(newer).toContainText('19.7%')
  await expect(history.getByRole('listitem')).toHaveCount(2)
  await expect(readout('Average logged calories')).toContainText('2,000 kcal')
  await expect(readout('Current daily calorie target')).toContainText('2,150 kcal')
  await expect(page.getByText(/Historical targets could not be verified/)).toBeVisible()
  await expect(readout('Logged calorie days')).toHaveText('2 of 29')
  const whoop = page.getByRole('region', { name: 'WHOOP estimated calories burned' })
  await expect(whoop).toContainText('1 of 3 saved cycles with timing')
  await expect(whoop.getByText('1,981 kcal', { exact: true })).toBeVisible()
  await expect(whoop.getByText('1,520 kcal so far', { exact: true })).toBeVisible()
  await expect(whoop.getByText(/Open at last update/)).toBeVisible()
  await expect(whoop.getByText('Estimate unavailable', { exact: true })).toBeVisible()
  await page.getByText('Daily calorie log', { exact: true }).click()
  await expect(page.getByRole('cell', { name: 'No meals logged', exact: true }).first()).toBeVisible()

  await newer.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(date).toHaveValue('2026-12-06')
  await bodyFat.fill('19.1')
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Weigh-in updated.' })).toBeVisible()
  await expect(newer).toContainText('19.1%')
  expect(writes[2]).toMatchObject({ method: 'PATCH', payload: {
    id: entries[1].id, measuredOn: '2026-12-06', weightKg: 79.8, bodyFatPercent: 19.1, timezone,
    expected: { measuredOn: '2026-12-06', weightKg: 79.8, bodyFatPercent: 19.7 },
  } })
  await expect(history.getByRole('listitem')).toHaveCount(2)

  await page.getByLabel('Trend period', { exact: true }).selectOption({ label: 'Last 90 days' })
  await expect(readout('Logged calorie days')).toHaveText('2 of 89')
  expect(reads).toContainEqual({ days: '30', endDate: '2026-12-07', timezone })
  expect(reads).toContainEqual({ days: '90', endDate: '2026-12-07', timezone })

  profile.preferences.units = 'imperial'
  await page.reload()
  await page.getByRole('button', { name: 'Trends', exact: true }).click()
  await expect(history.getByRole('listitem').filter({ hasText: '176.81 lb' })).toContainText('20.2%')
  expect(writes.map(write => write.method)).toEqual(['POST', 'POST', 'PATCH'])
  expect(unrelatedWrites).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false)
})

test('Nutrition recovers an unconfirmed weigh-in across navigation and reload', async ({ page }) => {
  const { entries, writes } = await installNutritionFixture(page, route => route.abort('failed'))
  const save = page.getByRole('button', { name: 'Save weigh-in', exact: true })
  const weight = page.getByLabel('Weight (kg)', { exact: true })
  const bodyFat = page.getByLabel('Body fat (%)', { exact: true })
  const date = page.getByLabel('Weigh-in date', { exact: true })
  const history = page.getByRole('region', { name: 'Weigh-in history', exact: true })

  await page.goto('/food-progress')
  await page.getByRole('button', { name: 'Log weigh-in', exact: true }).click()
  await date.fill('2026-12-04')
  await weight.fill('80.2')
  await bodyFat.fill('20.2')
  await save.click()
  await expect(page.getByRole('alert').filter({ hasText: /confirm|try again/i })).toBeVisible()
  expect(writes).toHaveLength(1)
  expect(entries).toHaveLength(1)

  await page.getByRole('button', { name: 'Day', exact: true }).click()
  await page.reload()
  await page.getByRole('button', { name: 'Trends', exact: true }).click()
  await page.getByRole('button', { name: 'Log weigh-in', exact: true }).click()
  await date.fill('2026-12-04')
  await weight.fill('80.2')
  await bodyFat.fill('20.2')
  await save.click()

  await expect(page.getByRole('status').filter({ hasText: 'Weigh-in saved.' })).toBeVisible()
  await expect(history.getByRole('listitem')).toHaveCount(1)
  await expect(history.getByRole('listitem').filter({ hasText: '80.2 kg' })).toContainText('20.2%')
  expect(writes).toEqual([writes[0], writes[0]])
  expect(entries).toHaveLength(1)
})

test('Nutrition keeps the weigh-in ID when a successful response arrives after leaving Trends', async ({ page }) => {
  let releaseResponse: () => void = () => {}
  const mayReply = new Promise<void>(resolve => { releaseResponse = resolve })
  const { entries, writes } = await installNutritionFixture(page, async (route, entry) => {
    await mayReply
    await json(route, { entry }, 201)
  })
  await page.addInitScript(() => {
    const readJson = Response.prototype.json
    Response.prototype.json = async function () {
      const body: unknown = await readJson.call(this)
      if (this.status === 201 && new URL(this.url).pathname === '/api/body-composition') {
        // The app handles the decoded receipt in microtasks before this timer runs.
        window.setTimeout(() => { document.documentElement.dataset.weighInReceiptDelivered = 'true' }, 0)
      }
      return body
    }
  })

  const heading = page.getByRole('heading', { name: 'Body composition and nutrition', exact: true })
  const open = page.getByRole('button', { name: 'Log weigh-in', exact: true })
  const save = page.getByRole('button', { name: 'Save weigh-in', exact: true })
  const date = page.getByLabel('Weigh-in date', { exact: true })
  const weight = page.getByLabel('Weight (kg)', { exact: true })
  const bodyFat = page.getByLabel('Body fat (%)', { exact: true })
  const history = page.getByRole('region', { name: 'Weigh-in history', exact: true })

  await page.goto('/food-progress')
  await open.click()
  await date.fill('2026-12-04')
  await weight.fill('80.2')
  await bodyFat.fill('20.2')
  await save.click()
  try {
    await expect.poll(() => entries.length).toBe(1)
    await page.getByRole('button', { name: 'Day', exact: true }).click()
    await expect(heading).toHaveCount(0)
  } finally {
    releaseResponse()
  }
  await expect(page.locator('html')).toHaveAttribute('data-weigh-in-receipt-delivered', 'true')
  await expect(page.getByRole('status').filter({ hasText: 'Weigh-in saved.' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Trends', exact: true }).click()
  await expect(heading).toBeVisible()
  await open.click()
  await date.fill('2026-12-04')
  await weight.fill('80.2')
  await bodyFat.fill('20.2')
  await save.click()
  await expect(page.getByRole('status').filter({ hasText: 'Weigh-in saved.' })).toBeVisible()
  await expect(history.getByRole('listitem')).toHaveCount(1)
  expect(writes).toEqual([writes[0], writes[0]])
  expect(entries).toHaveLength(1)
})
