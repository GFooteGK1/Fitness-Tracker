import { existsSync, writeFileSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createClient } from '@supabase/supabase-js'
import { afterEach, expect, it, vi } from 'vitest'
import { handleCoachingMcp } from '../../app/lib/coach/coaching-mcp-http'
import type { CoachingOAuthConfig } from '../../app/lib/auth/coaching-oauth'
import { sqlFile } from '../database/fixture'
import { targetFixture } from '../database/target-fixture'

const owner = '10000000-0000-4000-8000-000000000011'
const other = '10000000-0000-4000-8000-000000000012'
const foreignId = '10000000-0000-4000-8000-000000000013'
const config: CoachingOAuthConfig = {
  origin: 'https://socius.synthetic.invalid', supabaseUrl: 'https://auth.synthetic.invalid',
  issuer: 'https://auth.synthetic.invalid/auth/v1', resource: 'https://socius.synthetic.invalid/api/mcp',
  clientId: '20000000-0000-4000-8000-000000000011', publicKey: 'sb_publishable_synthetic',
  redirectUri: 'https://chatgpt.com/connector/oauth/synthetic',
  resourceMetadataUrl: 'https://socius.synthetic.invalid/.well-known/oauth-protected-resource/api/mcp',
}
const previewName = 'preview_socius_nutrition_change'
const confirmName = 'confirm_socius_nutrition_change'
const weighInName = 'save_socius_weigh_in'
const resourceUri = 'ui://socius/nutrition-change-v2.html'
const readEvidence = process.env.SOCIUS_NUTRITION_EVIDENCE
const mobileEvidence = process.env.SOCIUS_NUTRITION_MOBILE_SCREENSHOT
const isReplay = Boolean(readEvidence)
const record = (data: Record<string, unknown>) => {
  if (readEvidence) writeFileSync(readEvidence, JSON.stringify(data, null, 2) + '\n')
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

it('verifies reviewed Nutrition writes and direct weigh-ins at the MCP transport with isolated PostgreSQL rows', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-11T01:00:00Z'))
  vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
  vi.stubEnv('SOCIUS_MCP_ACTIVITY_UI_ENABLED', 'true')
  vi.stubEnv('SOCIUS_MCP_WRITES_ENABLED', 'true')
  vi.stubEnv('SOCIUS_MCP_NUTRITION_WRITES_ENABLED', 'true')
  vi.stubEnv('SOCIUS_MCP_NUTRITION_PROPOSAL_KEY', 'a'.repeat(64))

  const db = await targetFixture()
  const clients: Client[] = []
  try {
    await db.exec(sqlFile('supabase/migrations/20261208123604_body_composition_measurements.sql'))
    const migration = 'supabase/migrations/20261210233500_chatgpt_nutrition_weigh_ins.sql'
    if (existsSync(migration)) await db.exec(sqlFile(migration))
    await db.query('INSERT INTO auth.users (id) VALUES ($1),($2)', [owner, other])
    await db.query('INSERT INTO daily_targets(user_id,target_protein,target_carbs,target_fat,target_calories,tolerance_pct) VALUES ($1,150,200,60,1940,7.5),($2,140,150,55,1655,5)', [owner, other])
    await db.query('INSERT INTO body_composition_measurements(user_id,id,measured_on,weight_kg,body_fat_percent) VALUES ($1,$2,$3,95,24)',
      [other, foreignId, '2026-12-10'])
    const measureRows = () => db.query<Record<string, unknown>>('SELECT *, measured_on::text AS day FROM body_composition_measurements WHERE user_id=$1 ORDER BY created_at,id', [owner])
    const targetRow = async () => (await db.query<Record<string, unknown>>('SELECT * FROM daily_targets WHERE user_id=$1', [owner])).rows[0]
    let writes = 0
    let loseReadback = false
    let failAfterWrite = false

    // Translate only this fixture's supported PostgREST requests into SQL under
    // the authenticated role. The app still uses the real Supabase query builder.
    function dataClient(subject: string) {
      const safeColumn = (field: string) => {
        if (!/^[a-z_]+$/.test(field)) throw new Error('Unexpected fixture column')
        return field
      }
      const api = createClient(config.supabaseUrl, config.publicKey, { auth: { persistSession: false }, global: {
        fetch: async (input, init) => {
          const { pathname, searchParams } = new URL(String(input))
          const table = pathname.split('/').at(-1)
          if (table !== 'daily_targets' && table !== 'body_composition_measurements') throw new Error('Unexpected fixture table')
          const method = init?.method ?? 'GET'
          if (method === 'GET' && loseReadback) {
            loseReadback = false
            return Response.json({ code: 'unavailable' }, { status: 503 })
          }
          const params: unknown[] = []
          const param = (value: unknown) => '$' + params.push(value)
          const fields = (searchParams.get('select') ?? 'id').split(',').map(safeColumn)
            .map(field => field === 'measured_on' ? 'measured_on::text AS measured_on' : field).join(',')
          const where = [...searchParams].filter(([key]) => !['select', 'order', 'offset', 'limit'].includes(key)).map(([field, filter]) => {
            if (filter === 'is.null') return safeColumn(field) + ' IS NULL'
            const operators: Record<string, string> = { eq: '=', gte: '>=', lte: '<=' }
            const operator = operators[filter.slice(0, filter.indexOf('.'))]
            if (!operator) throw new Error('Unexpected fixture filter')
            return safeColumn(field) + operator + param(filter.slice(filter.indexOf('.') + 1))
          }).join(' AND ') || 'true'
          let sql = `SELECT ${fields} FROM ${table} WHERE ${where}`
          if (method === 'POST' || method === 'PATCH') {
            const values = Object.entries(JSON.parse(String(init?.body)))
            const columns = values.map(([name]) => safeColumn(name))
            sql = method === 'POST'
              ? `INSERT INTO ${table} (${columns.join(',')}) VALUES (${values.map(([, value]) => param(value)).join(',')})`
              : `UPDATE ${table} SET ${values.map(([, value], index) => columns[index] + '=' + param(value)).join(',')} WHERE ${where} RETURNING ${fields}`
          }
          try {
            const result = await db.transaction(async tx => {
              await tx.exec('SET LOCAL ROLE authenticated')
              await tx.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [subject])
              return tx.query(sql, params)
            })
            if (method !== 'GET') {
              writes += result.affectedRows ?? 0
              if (failAfterWrite) {
                failAfterWrite = false
                loseReadback = true
              }
            }
            if (method === 'POST') return new Response(null, { status: 201 })
            if (method === 'PATCH') {
              return result.rows.length ? Response.json(result.rows[0])
                : Response.json({ code: 'PGRST116', details: 'The result contains 0 rows' }, { status: 406 })
            }
            return Response.json(result.rows, { headers: {
              'Content-Range': result.rows.length ? '0-' + (result.rows.length - 1) + '/' + result.rows.length : '*/0',
            } })
          } catch (error) {
            const code = (error as { code?: string }).code ?? 'unexpected'
            return Response.json({ code }, { status: code === '23505' ? 409 : 500 })
          }
        },
      } })
      const session = { active: true, user: subject }
      Object.assign(api.auth, {
        getClaims: async () => ({ data: { claims: {
          iss: config.issuer, aud: config.resource, client_id: config.clientId, sub: subject, role: 'authenticated',
          scope: 'email', session_id: '30000000-0000-4000-8000-000000000011', exp: Date.now() / 1000 + 600,
        } }, error: null }),
        getUser: async () => ({ data: { user: { id: session.user } }, error: null }),
      })
      return { api, session }
    }
    async function connect(subject = owner) {
      const { api, session } = dataClient(subject)
      const client = new Client({ name: 'synthetic-nutrition-fixture', version: '1.0.0' })
      await client.connect(new StreamableHTTPClientTransport(new URL(config.resource), {
        requestInit: { headers: { Authorization: 'Bearer synthetic-token' } },
        fetch: (input, init) => handleCoachingMcp(new Request(input, init), config, {
          client: () => api,
          fetch: async () => session.active ? Response.json({ sub: subject }) : new Response(null, { status: 403 }),
        }),
      }))
      clients.push(client)
      return { client, session }
    }

    const { client, session } = await connect()
    const legacyUri = 'ui://socius/nutrition-change-v1.html'
    expect((await client.readResource({ uri: legacyUri })).contents).toEqual(
      (await client.readResource({ uri: resourceUri })).contents.map(content => ({ ...content, uri: legacyUri })),
    )
    const descriptors = (await client.listTools()).tools
    const available = descriptors.some(tool => tool.name === previewName)
    if (!available && isReplay && !existsSync(migration)) {
      record({ available, previewNoWrite: null, targets: null, localDate: null, createCount: null,
        weightKg: null, bodyFat: null, timezone: null, inputUnit: null, conflict: null, mobile: null })
      return
    }
    expect(available).toBe(true)
    expect(descriptors.find(tool => tool.name === confirmName)?._meta?.ui).toEqual({ visibility: ['app'] })
    expect(descriptors.find(tool => tool.name === weighInName)).toMatchObject({
      annotations: { readOnlyHint: false, idempotentHint: true },
      _meta: { ui: { visibility: ['model'] } },
    })
    for (const name of [previewName, confirmName, weighInName]) {
      expect(descriptors.find(tool => tool.name === name)?._meta?.securitySchemes).toEqual([{ type: 'oauth2', scopes: ['email'] }])
    }
    const call = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args })
    const preview = (args: Record<string, unknown>) => call(previewName, args)
    const token = (proposal: Awaited<ReturnType<typeof preview>>) => {
      expect(proposal.structuredContent).toMatchObject({ status: 'proposed' })
      expect(proposal.structuredContent).not.toHaveProperty('nutritionProposal')
      expect(proposal._meta?.nutritionProposal).toEqual(expect.any(String))
      return String(proposal._meta?.nutritionProposal)
    }
    const commit = (proposal: string) => call(confirmName, { proposal })
    const targetArgs = { action: 'edit_targets', patch: { targetProtein: 160 } }
    const initial = await targetRow()
    const target = await preview(targetArgs)
    const previewNoWrite = writes === 0 && (await targetRow()).target_protein === initial.target_protein
    expect(previewNoWrite).toBe(true)
    expect(target.structuredContent).toMatchObject({ review: { lines: expect.arrayContaining(['Protein · 150 g → 160 g', 'Calories · 1940 kcal → 1980 kcal']) } })
    expect((await commit(token(target).replace(/^./, 'X'))).isError).toBe(true)
    expect((await preview({ ...targetArgs, owner: other })).isError).toBe(true)
    expect((await preview({ action: 'edit_targets', patch: { targetCalories: 2000 } })).isError).toBe(true)
    expect((await preview({ action: 'edit_targets', patch: { targetFat: 0.001 } })).isError).toBe(true)
    session.user = other
    await expect(commit(token(target))).rejects.toThrow()
    session.user = owner
    expect(writes).toBe(0)

    let mobile: boolean | null = null
    if (mobileEvidence) {
      const { chromium } = await import('playwright')
      const browser = await chromium.launch({ headless: true })
      try {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
        const card = await client.readResource({ uri: resourceUri })
        const content = card.contents[0]
        const markup = 'text' in content ? content.text : null
        expect(typeof markup).toBe('string')
        await page.route('https://socius.synthetic.invalid/card', route => route.fulfill({ contentType: 'text/html', body: String(markup) }))
        await page.exposeFunction('fixturePreview', () => target)
        await page.exposeFunction('fixtureConfirm', (payload: { name: string; arguments: Record<string, unknown> }) =>
          call(payload.name, payload.arguments))
        await page.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1">
          <style>body{margin:0}iframe{border:0;width:100%;height:360px}</style>
          <script>addEventListener('message', async ({data,source})=>{
            if(source!==document.querySelector('iframe')?.contentWindow)return;
            const reply=result=>source.postMessage({jsonrpc:'2.0',id:data.id,result},'*');
            if(data.method==='ui/initialize')reply({hostContext:{theme:'light'}});
            if(data.method==='ui/notifications/initialized'){
              source.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:await fixturePreview()},'*');
            }
            if(data.method==='tools/call')reply(await fixtureConfirm(data.params));
          });</script><iframe title="Socius review" sandbox="allow-scripts" src="https://socius.synthetic.invalid/card"></iframe>`)
        const frame = page.frameLocator('iframe')
        const button = frame.getByRole('button', { name: 'Confirm and save' })
        await button.waitFor()
        const bounds = await button.boundingBox()
        expect(bounds?.height).toBeGreaterThanOrEqual(44)
        expect((bounds?.x ?? 390) + (bounds?.width ?? 390)).toBeLessThanOrEqual(390)
        await page.screenshot({ path: mobileEvidence })
        expect(writes).toBe(0)
        await button.tap()
        await frame.getByText('Saved and verified.').waitFor()
        mobile = true
      } finally {
        await browser.close()
      }
    } else {
      expect((await commit(token(target))).structuredContent).toMatchObject({ status: 'saved' })
    }
    const targets = await targetRow()
    expect(targets).toMatchObject({ target_protein: '160.00', target_carbs: '200.00', target_fat: '60.00',
      target_calories: '1980.00', tolerance_pct: '7.50' })
    expect((await commit(token(target))).structuredContent).toMatchObject({ status: 'saved' })
    expect(writes).toBe(1)

    const staleTarget = token(await preview({ action: 'edit_targets', patch: { targetFat: 65 } }))
    await db.query('UPDATE daily_targets SET target_carbs=210 WHERE user_id=$1', [owner])
    await db.query('UPDATE daily_targets SET target_carbs=200 WHERE user_id=$1', [owner])
    const conflict = ((await commit(staleTarget)).structuredContent as Record<string, unknown> | undefined)?.status
    expect(conflict).toBe('conflict')
    expect((await targetRow()).target_fat).toBe('60.00')
    expect(writes).toBe(1)

    const newEntry = { action: 'add_weigh_in', measuredOn: 'today', timezone: 'America/Chicago', weight: { value: 180, unit: 'lb' } }
    expect((await preview({ ...newEntry, weight: { value: 180 } })).isError).toBe(true)
    expect((await preview({ ...newEntry, measuredOn: '2026-12-11' })).isError).toBe(true)
    const weighIn = token(await preview(newEntry))
    expect((await measureRows()).rows).toHaveLength(0)
    failAfterWrite = true
    expect((await commit(weighIn)).structuredContent).toMatchObject({ status: 'unconfirmed' })
    const saved = await commit(weighIn)
    expect(saved.structuredContent).toMatchObject({ status: 'saved', entry: {
      measuredOn: '2026-12-10', weightKg: 81.647, bodyFatPercent: null, timezone: 'America/Chicago', weightUnit: 'lb',
    } })
    const created = (await measureRows()).rows
    expect(created).toHaveLength(1)
    const [measurement] = created
    const history = await call('get_nutrition_trends', { days: 30, timezone: 'America/Chicago' })
    const id = String(measurement.id)
    expect(history.structuredContent).toMatchObject({
      entries: [{ id, measuredOn: '2026-12-10', weightKg: 81.647, bodyFatPercent: null }],
      coverage: { composition: { status: 'available', measuredDays: 1 } },
    })
    expect((await preview({ action: 'correct_weigh_in', id: foreignId, changes: { bodyFatPercent: 13 } })).isError).toBe(true)
    const correction = (changes: Record<string, unknown>) => preview({ action: 'correct_weigh_in', id, changes })
    const stale = token(await correction({ bodyFatPercent: 22 }))
    const valid = token(await correction({ bodyFatPercent: 18 }))
    expect((await commit(valid)).structuredContent).toMatchObject({ status: 'saved', entry: { id, bodyFatPercent: 18, weightKg: 81.647 } })
    expect((await commit(stale)).structuredContent).toEqual({ status: 'conflict' })
    const weightOnly = token(await correction({ weight: { value: 82, unit: 'kg' } }))
    expect((await commit(weightOnly)).structuredContent).toMatchObject({ status: 'saved', entry: {
      bodyFatPercent: 18, weightKg: 82, timezone: 'America/Chicago', weightUnit: 'kg',
    } })
    expect((await commit(weighIn)).structuredContent).toMatchObject({ status: 'already_exists', entry: { id, weightKg: 82 } })
    expect((await measureRows()).rows).toHaveLength(1)
    expect((await commit(token(await preview(newEntry)))).structuredContent).toMatchObject({ status: 'saved' })
    expect((await measureRows()).rows).toHaveLength(2)
    expect((await db.query('SELECT weight_kg FROM body_composition_measurements WHERE id=$1', [foreignId])).rows).toEqual([{ weight_kg: '95.000' }])

    const foreign = await connect(other)
    expect((await foreign.client.listTools()).tools.some(tool => [previewName, weighInName].includes(tool.name))).toBe(false)
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', other)
    expect((await foreign.client.callTool({ name: confirmName, arguments: { proposal: weighIn } })).isError).toBe(true)
    vi.stubEnv('SOCIUS_MCP_TODAY_OWNER_ID', owner)
    vi.setSystemTime(new Date('2026-12-11T01:16:00Z'))
    expect((await commit(token(target))).structuredContent).toEqual({ status: 'expired' })
    expect((await commit(weightOnly)).structuredContent).toMatchObject({ status: 'saved', entry: { id, weightKg: 82 } })

    // Direct entry creates one measured record. It cannot apply a correction or a target edit.
    const direct = {
      requestId: '40000000-0000-4000-8000-000000000001',
      measuredOn: '2026-12-10', timezone: 'America/Chicago', weight: { value: 200, unit: 'lb' },
    }
    const save = (changes: Record<string, unknown> = {}) => call(weighInName, { ...direct, ...changes })
    const beforeDirect = writes
    await expect(foreign.client.callTool({ name: weighInName, arguments: direct })).rejects.toThrow('Unknown tool')
    session.user = other
    await expect(save()).rejects.toThrow()
    session.user = owner
    // The UTC clock already says Dec 11 but it is still Dec 10 in Chicago.
    for (const invalid of [
      { measuredOn: '2026-12-11' }, { measuredOn: 'today' }, { measuredOn: '2026-02-29' },
      { timezone: 'not/a-zone' }, { timezone: undefined }, { requestId: 'invalid' },
      { weight: { value: 200 } }, { weight: { value: '200', unit: 'lb' } },
      { weight: { value: 19, unit: 'kg' } }, { weight: { value: 501, unit: 'kg' } },
      { bodyFatPercent: 100 }, { bodyFatPercent: 0 }, { owner: other },
      targetArgs, { id, action: 'correct_weigh_in' }, { proposal: weighIn },
    ]) {
      expect((await save(invalid)).isError, JSON.stringify(invalid)).toBe(true)
    }
    expect(writes).toBe(beforeDirect)

    failAfterWrite = true
    expect((await save()).structuredContent).toMatchObject({ status: 'unconfirmed' })
    expect(writes).toBe(beforeDirect + 1)
    vi.setSystemTime(new Date('2026-12-11T06:01:00Z'))
    const replay = await save()
    expect(replay.structuredContent).toMatchObject({ status: 'saved', entry: {
      measuredOn: '2026-12-10', weightKg: 90.718, weightUnit: 'lb', timezone: 'America/Chicago', bodyFatPercent: null,
    } })
    for (const conflict of [
      { weight: { value: 90.718, unit: 'kg' } }, { measuredOn: '2026-12-11' },
      { timezone: 'America/New_York' }, { bodyFatPercent: 15 },
    ]) {
      expect((await save(conflict)).structuredContent).toMatchObject({ status: 'conflict' })
    }
    expect(writes).toBe(beforeDirect + 1)
    expect((await measureRows()).rows.filter(row => row.nutrition_revision === direct.requestId)).toEqual([
      expect.objectContaining({ user_id: owner, day: direct.measuredOn, weight_kg: '90.718',
        body_fat_percent: null, measured_timezone: direct.timezone, weight_input_unit: 'lb' }),
    ])
    expect((await save({ requestId: '40000000-0000-4000-8000-000000000002',
      weight: { value: 80, unit: 'kg' }, bodyFatPercent: 17.5 })).structuredContent)
      .toMatchObject({ status: 'saved', entry: { weightKg: 80, weightUnit: 'kg', bodyFatPercent: 17.5 } })
    expect(writes).toBe(beforeDirect + 2)
    // Even if the current value matches, a corrected revision can no longer prove the original request.
    await db.query('UPDATE body_composition_measurements SET weight_kg=weight_kg WHERE user_id=$1 AND nutrition_revision=$2',
      [owner, direct.requestId])
    expect((await save()).structuredContent).toMatchObject({ status: 'conflict' })
    for (const key of ['SOCIUS_MCP_WRITES_ENABLED', 'SOCIUS_MCP_ACTIVITY_UI_ENABLED', 'SOCIUS_MCP_NUTRITION_PROPOSAL_KEY']) {
      const original = process.env[key]
      vi.stubEnv(key, undefined)
      expect((await client.listTools()).tools.some(tool => tool.name === weighInName)).toBe(false)
      await expect(save()).rejects.toThrow('Unknown tool')
      vi.stubEnv(key, original)
    }
    vi.stubEnv('SOCIUS_MCP_NUTRITION_WRITES_ENABLED', undefined)
    expect((await client.listTools()).tools.some(tool => tool.name === previewName)).toBe(false)
    expect((await client.listTools()).tools.some(tool => tool.name === weighInName)).toBe(false)
    await expect(save()).rejects.toThrow('Unknown tool')
    await expect(commit(weighIn)).rejects.toThrow('Unknown tool')
    record({ available, previewNoWrite, targets: [targets.target_protein, targets.target_carbs, targets.target_fat,
      targets.target_calories, targets.tolerance_pct], localDate: measurement.day,
      createCount: created.length, weightKg: measurement.weight_kg, bodyFat: measurement.body_fat_percent,
      timezone: measurement.measured_timezone, inputUnit: measurement.weight_input_unit, conflict, mobile })
  } finally {
    await Promise.all(clients.map(client => client.close()))
    await db.close()
  }
}, 45_000)
