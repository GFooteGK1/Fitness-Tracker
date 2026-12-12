import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { coachingReferencePointer, readCoachingReference, COACHING_REFERENCE_DOMAINS, COACHING_REFERENCE_MAX_RESPONSE_BYTES, COACHING_REFERENCE_VERSION } from '../../app/lib/coach/external-coaching-reference'
import { createCoachingReferenceTool } from '../../app/lib/coach/coaching-reference-tool'
import { contextClient, contextOwner } from '../fixtures/coaching-context'

const policy = { clientId: 'synthetic-client', issuer: 'https://auth.invalid', resource: 'https://synthetic.invalid/api/mcp' }
const principal = () => ({ ...policy, subject: contextOwner, role: 'authenticated', expiresAt: Date.now() + 60_000 })
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex')
const assessmentVersion = 'external-coaching-0.3.0'
const legacyVersion = 'external-coaching-0.1.0'

afterEach(() => vi.restoreAllMocks())

describe('versioned external coaching publication', () => {
  it('returns core, explicit authority, review scope, provenance and supersession independently of athlete data', () => {
    const result = readCoachingReference({})
    expect(result.selectedDomains).toEqual([])
    expect(result.reference.domains).toEqual({})
    expect(result.version).toBe('external-coaching-0.3.2')
    expect(result.reference.review).toMatchObject({ interfaceReviewedAt: '2026-12-12', inheritedEvidenceReviewDate: '2026-10-17' })
    expect(result.reference.provenance.map(source => source.sourcePath)).toContain('docs/decisions/ADR-0039-chosen-llm-and-durable-context.md')
    expect(result.reference.supersession.scope).toBe('external_chosen_llm_interface_only')
    expect(result.reference.supersession.replacement).toContain('selected LLM authors programming')
    expect(result.reference.intendedPopulation).toContain('Generally healthy adult athletes')
    expect(result.reference.safetyBoundary.join(' ')).toContain('Do not diagnose, treat, rehabilitate')
    expect(result.reference.safetyBoundary.join(' ')).toContain('sharp or escalating pain')
    expect(JSON.stringify(result.reference)).not.toMatch(/Greg|APEX|five training days|five-day/i)
    expect(result.selectedContentHash).toBe(hash(result.reference))
  })

  it('includes the ordered programming method and evidence links in a core-only read', () => {
    const { reference } = readCoachingReference({})
    expect(reference).toMatchObject({
      programmingGuide: {
        scope: expect.any(String),
        steps: ['assess_goals', 'choose_block_focus', 'set_build_and_maintenance_dose',
          'organize_high_low', 'progress_from_evidence', 'review_month'].map(id => ({
          id, title: expect.any(String), instructions: expect.arrayContaining([expect.any(String)]),
        })),
        sources: expect.arrayContaining([expect.objectContaining({ title: expect.any(String), url: expect.stringMatching(/^https:\/\//), scope: expect.any(String) })]),
      },
    })
  })

  it('keeps the 0.2 publication immutable and changes only the intended programming steps', () => {
    const previous = readCoachingReference({ version: 'external-coaching-0.2.0' })
    const current = readCoachingReference({})
    expect(previous.contentHash).toBe('3f76a97db3682acd0be002ff23c7fca6ca0c430ef63af1f4584f3c26974c7146')
    expect(hash(previous.reference)).toBe(previous.selectedContentHash)
    expect(current.contentHash).not.toBe(previous.contentHash)
    const priorSteps = previous.reference.programmingGuide?.steps
    const currentSteps = current.reference.programmingGuide?.steps
    const changedSteps = ['assess_goals', 'set_build_and_maintenance_dose', 'progress_from_evidence']
    expect(currentSteps?.filter(step => !changedSteps.includes(step.id))).toEqual(priorSteps?.filter(step => !changedSteps.includes(step.id)))
    const assessment = currentSteps?.find(step => step.id === 'assess_goals')?.instructions.join(' ')
    expect(assessment).toContain('Use the named protocol’s attempt count and scoring. Keep practice separate.')
    expect(assessment).not.toContain('best of three')
    expect(assessment).toContain('show each observed time with its distance, units and timing method')
    expect(assessment).toContain('never score them as measured finishes')
    expect(assessment).toContain('do not merge their trends or award a cross-method personal record')
    expect(assessment).toContain('establish a new baseline or test the methods side by side')
    expect(priorSteps?.[0].instructions.join(' ')).not.toContain('cross-method personal record')
  })

  it('returns strength calibration, dose rules and athlete-led velocity interpretation in the core', () => {
    const steps = readCoachingReference({}).reference.programmingGuide?.steps
    const instructions = (id: string) => steps?.find(step => step.id === id)?.instructions.join(' ')
    expect(instructions('assess_goals')).toContain('7–8RM is a rough heavy-load proxy')
    expect(instructions('assess_goals')).toContain('propose a safe submaximal assessment')
    expect(instructions('set_build_and_maintenance_dose')).toContain('80% or more')
    expect(instructions('set_build_and_maintenance_dose')).toContain('rep-capacity work are not held to that floor')
    expect(instructions('progress_from_evidence')).toContain('device and velocity metric')
    expect(instructions('progress_from_evidence')).toContain('If the athlete still feels off, hold or reduce')
    expect(instructions('progress_from_evidence')).toContain('If velocity is missing')
  })

  it('offers a bounded bench volume trial without changing the athlete plan', () => {
    const previous = readCoachingReference({ version: 'external-coaching-0.2.0' })
    const current = readCoachingReference({})
    const step = (publication: typeof current) => publication.reference.programmingGuide?.steps.find(s => s.id === 'set_build_and_maintenance_dose')
    const guidance = step(current)?.instructions.join(' ')
    expect(guidance).toContain('Optional 3–7 bench volume trial')
    expect(guidance).toContain('replace, rather than add to')
    expect(guidance).toContain('separate heavy exposure')
    expect(guidance).toContain('3, 4, 5, 6, 7 reps with 15 seconds between sets')
    expect(guidance).toContain('fresh retest at the same load')
    expect(guidance).toContain('not substitutes')
    expect(step(previous)?.instructions.join(' ')).not.toContain('Optional 3–7')
    expect(current.reference.programmingGuide?.sources).toContainEqual(expect.objectContaining({
      url: 'https://www.sciencedirect.com/science/article/pii/S0765159716300296',
      scope: expect.stringContaining('did not test fixed-load rep endurance'),
    }))
  })

  it('adds optional yielding hold examples without changing the previous publication or programming guide', () => {
    const oldReference = readCoachingReference({ version: 'external-coaching-0.3.1', domains: ['isometrics'] })
    const current = readCoachingReference({ domains: ['isometrics'] })
    expect(oldReference.contentHash).toBe('4e22dd2bc8cfa510197c7c38b17891471ea7fa490b37048e7750ab224722c792')
    const oldIso = oldReference.reference.domains.isometrics ?? []
    const additions = current.reference.domains.isometrics?.join(' ') ?? ''
    for (const text of ['split-squat hold', 'single-leg calf hold', 'Copenhagen plank',
      'single-leg hamstring bridge hold', '2 × 30 seconds', 'Not a default dose',
      'side, rest, frequency and load unstated', 'not max intent']) {
      expect(additions).toContain(text)
    }
    expect(oldIso.join(' ')).not.toContain('Copenhagen plank')
    expect(current.reference.programmingGuide).toEqual(oldReference.reference.programmingGuide)
  })

  it('keeps the 0.3 publication immutable when the cardio chart becomes current', () => {
    const input = { domains: ['conditioning', 'assessment', 'power', 'strength'] }
    const earlier = readCoachingReference({ ...input, version: assessmentVersion })
    const current = readCoachingReference(input)
    expect(earlier.contentHash).toBe('816fd3dad84e450296ca87024e2bd7a68501e844a8ebb7c98e454fa5f7b4c8eb')
    expect(hash(earlier.reference)).toBe(earlier.selectedContentHash)
    expect(earlier.reference.domains.conditioning?.join(' ')).not.toContain('cardio')
    expect(current.reference.programmingGuide).toEqual(earlier.reference.programmingGuide)
    expect(current.reference.domains.assessment).toEqual(earlier.reference.domains.assessment)
    expect(current.reference.domains.power).toEqual(earlier.reference.domains.power)
    expect(current.reference.domains.strength).toEqual(earlier.reference.domains.strength)
  })

  it('preserves the previously published body and hashes for explicit legacy reads', () => {
    const legacy = readCoachingReference({ version: legacyVersion, domains: ['isometrics', 'power', 'strength', 'assessment'] })
    expect(legacy).toMatchObject({
      version: legacyVersion,
      contentHash: '585d5ce41d96cbe34e1b8cc47dd605983ba39d4d982002a109cbd787b4bde5ae',
      selectedContentHash: 'e7e33b7c2ceb467be141b00a76c684ced72efc1527868f462cbe1ae9fb36289f',
      selectedDomains: ['assessment', 'strength', 'power', 'isometrics'],
      reference: { review: { interfaceReviewedAt: '2026-10-19' } },
    })
    expect(legacy.reference).not.toHaveProperty('programmingGuide')
    expect(hash(legacy.reference)).toBe(legacy.selectedContentHash)
    const legacyTail = readCoachingReference({ version: legacyVersion, domains: ['recovery', 'conditioning'] })
    const complete = { ...legacy.reference, domains: {
      assessment: legacy.reference.domains.assessment, strength: legacy.reference.domains.strength, power: legacy.reference.domains.power,
      conditioning: legacyTail.reference.domains.conditioning, recovery: legacyTail.reference.domains.recovery, isometrics: legacy.reference.domains.isometrics,
    } }
    expect(hash(complete)).toBe(legacy.contentHash)
    expect(coachingReferencePointer(legacyVersion)).toMatchObject({
      status: 'available', version: legacyVersion, contentHash: legacy.contentHash, reviewedAt: '2026-10-19',
    })
    expect(coachingReferencePointer()).toMatchObject({ status: 'available', version: COACHING_REFERENCE_VERSION })
  })

  it('binds the context pointer to the complete immutable publication and canonicalizes requested section order', () => {
    const first = readCoachingReference({ domains: ['conditioning', 'assessment', 'power', 'strength'] })
    const second = readCoachingReference({ domains: ['isometrics', 'recovery'] })
    const complete = { ...first.reference, domains: { ...first.reference.domains, ...second.reference.domains } }
    expect(hash(complete)).toBe(first.contentHash)
    expect(coachingReferencePointer()).toMatchObject({ status: 'available', version: first.version, contentHash: hash(complete), hashScope: 'complete_publication' })
    expect(readCoachingReference({ domains: ['strength', 'assessment'] })).toEqual(readCoachingReference({ domains: ['assessment', 'strength'] }))
    const original = readCoachingReference({ domains: ['isometrics'] })
    const mutated = readCoachingReference({ domains: ['isometrics'] })
    mutated.reference.principles[0] = 'mutated'
    mutated.reference.domains.isometrics?.push('mutated')
    mutated.reference.review.interfaceReviewedAt = 'mutated'
    expect(readCoachingReference({ domains: ['isometrics'] })).toEqual(original)
    expect(coachingReferencePointer('unknown')).toEqual({ status: 'unpublished', tool: 'get_coaching_reference', requestedVersion: 'unknown', reference: null })
  })

  it.each([null, [], 'strength', { version: 'unknown' }, { version: null }, { domains: 'strength' }, { domains: ['unknown'] },
    { domains: ['strength', 'strength'] }, { domains: ['assessment', 'strength', 'power', 'conditioning', 'recovery'] },
    { domains: [null] }, { user_id: 'foreign' }, { token: 'secret' }, { url: 'https://elsewhere.invalid' }, { sql: 'SELECT secret' }])('rejects invalid or unbounded selectors %j', input => {
    expect(() => readCoachingReference(input)).toThrow()
  })
})

describe('reference tool authorization and effect boundary', () => {
  it('uses verified principal plus db identity and returns bounded matching text/structured content with no domain effects', async () => {
    const { db, writes } = contextClient()
    const rpc = vi.fn(() => { throw new Error('RPC forbidden') })
    Object.assign(db, { rpc })
    const tool = createCoachingReferenceTool(async () => ({ principal: principal(), db }), policy)
    const domains = ['assessment', 'strength', 'power', 'isometrics']
    const result = await tool.call({ domains })
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent)
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(COACHING_REFERENCE_MAX_RESPONSE_BYTES)
    expect(result.structuredContent.reference.reference.domains.isometrics?.join(' ')).toContain('mandates no daily cadence')
    expect(db.auth.getUser).toHaveBeenCalledTimes(1)
    expect(db.from).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
    expect(writes).not.toHaveBeenCalled()
  })

  it('serves the chart as optional conditioning guidance with explicit units and limits', async () => {
    const { db } = contextClient()
    const tool = createCoachingReferenceTool(async () => ({ principal: principal(), db }), policy)
    const result = await tool.call({ domains: ['conditioning'] })
    const guidance = result.structuredContent.reference.reference.domains.conditioning?.join(' ')
    expect(guidance).toContain('D = run meters. Cal = console calories, M/F = chart columns')
    expect(guidance).toContain('Row/SkiErg: 1.25 × D m or cal M 0.09 × D, F 0.065 × D')
    expect(guidance).toContain('BikeErg: 2.5 × D m or 0.10 × D cal')
    expect(guidance).toContain('Air Bike cal: M 0.075 × D, F 0.055 × D')
    expect(guidance).toContain('halves up')
    expect(guidance).toContain('Air Bike for 100 m: 8/6 cal (M/F)')
    expect(guidance).toContain('400 m: Row/SkiErg 500 m or 36/26 cal, BikeErg 1,000 m or 40 cal, Air Bike 30/22 cal')
    expect(guidance).toContain('Optional user-supplied heuristic')
    expect(guidance).toContain('Unvalidated conversions. Match work time and RPE. Log actual modality.')
    expect(guidance).toContain('No substitute for sprint/jump skill or measured run results')
    expect(guidance).toContain('do not estimate WHOOP or daily burn')
    expect(db.from).not.toHaveBeenCalled()
  })

  it('keeps every supported domain selection within the actual tool response budget', async () => {
    const { db } = contextClient()
    const tool = createCoachingReferenceTool(async () => ({ principal: principal(), db }), policy)
    const available = [...COACHING_REFERENCE_DOMAINS]
    let selections = 0
    for (let mask = 0; mask < 2 ** available.length; mask++) {
      const domains = available.filter((_, index) => (mask & (1 << index)) !== 0)
      if (domains.length > 4) continue
      const result = await tool.call({ domains })
      expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent)
      expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(COACHING_REFERENCE_MAX_RESPONSE_BYTES)
      expect(result.structuredContent.reference.selectedDomains).toEqual(domains)
      selections++
    }
    expect(selections).toBe(57)
    expect(db.from).not.toHaveBeenCalled()
  })

  it.each([{ subject: '' }, { clientId: 'other' }, { issuer: 'other' }, { resource: 'other' }, { expiresAt: 0 },
    { expiresAt: NaN }, { role: 'anon' }, { role: 'service_role' }])('rejects unqualified principal %j before db identity or domain access', async patch => {
    const { db } = contextClient()
    const tool = createCoachingReferenceTool(async () => ({ principal: { ...principal(), ...patch }, db }), policy)
    await expect(tool.call({})).rejects.toMatchObject({ status: 401 })
    expect(db.auth.getUser).not.toHaveBeenCalled()
    expect(db.from).not.toHaveBeenCalled()
  })

  it('rejects db subject mismatch and authentication errors before returning reference', async () => {
    const { db } = contextClient()
    const tool = createCoachingReferenceTool(async () => ({ principal: { ...principal(), subject: 'foreign' }, db }), policy)
    await expect(tool.call({})).rejects.toMatchObject({ status: 401 })
    vi.mocked(db.auth.getUser).mockResolvedValueOnce({ data: { user: null }, error: new Error('private') } as never)
    await expect(tool.call({})).rejects.toMatchObject({ status: 401 })
    expect(db.from).not.toHaveBeenCalled()
  })

  it('redacts verifier failures and does not fall back to another client', async () => {
    const tool = createCoachingReferenceTool(async () => { throw new Error('PRIVATE-CREDENTIAL') }, policy)
    await expect(tool.call({})).rejects.toMatchObject({ status: 503, message: 'Coaching reference is unavailable' })
  })
})
