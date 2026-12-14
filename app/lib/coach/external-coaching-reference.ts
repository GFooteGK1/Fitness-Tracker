import { createHash } from 'node:crypto'
import { CoachingContextError, contextObject } from './coaching-context'
import { COACHING_PROGRAMMING_GUIDE } from './coaching-programming-guide'

const LEGACY_COACHING_REFERENCE_VERSION = 'external-coaching-0.1.0'
const PREVIOUS_COACHING_REFERENCE_VERSION = 'external-coaching-0.2.0'
const ASSESSMENT_COACHING_REFERENCE_VERSION = 'external-coaching-0.3.0'
const CARDIO_COACHING_REFERENCE_VERSION = 'external-coaching-0.3.1'
export const COACHING_REFERENCE_VERSION = 'external-coaching-0.3.2'
export const COACHING_REFERENCE_MAX_DOMAINS = 4
export const COACHING_REFERENCE_MAX_RESPONSE_BYTES = 32_768
export const COACHING_REFERENCE_DOMAINS = ['assessment', 'strength', 'power', 'conditioning', 'recovery', 'isometrics'] as const
type Domain = typeof COACHING_REFERENCE_DOMAINS[number]

// A new publication requires a new version and editorial review. Never overwrite
// an older publication to silently change a historical version's meaning.
const legacyPublication = {
  schemaVersion: 1,
  version: LEGACY_COACHING_REFERENCE_VERSION,
  authority: 'general_reference_not_athlete_records',
  intendedPopulation: 'Generally healthy adult athletes seeking general wellness and athletic development.',
  review: { status: 'reviewed', interfaceReviewedAt: '2026-10-19', inheritedEvidenceReviewDate: '2026-10-17',
    scope: 'External interface and qualitative adaptation of existing repository guidance. No new sports-science review or numeric target validation.' },
  provenance: [
    { sourcePath: 'docs/decisions/ADR-0039-chosen-llm-and-durable-context.md', sourceVersion: '2026-10-19', role: 'authority_boundary' },
    { sourcePath: 'docs/coach/training-doctrine.md', sourceVersion: '0.1.1', role: 'qualitative_training_principles',
      coverage: 'The 2026-10-17 evidence review covered the isometric supplement; other sections retain their earlier review.' },
    { sourcePath: 'app/lib/coach/isometric-guidance.ts', sourceVersion: 'isometric-guidance-0.1.0', role: 'qualitative_isometric_guidance' },
    { sourcePath: 'app/lib/coach/external-coaching-reference.ts', sourceVersion: LEGACY_COACHING_REFERENCE_VERSION, role: 'published_external_reference' },
  ],
  supersession: { scope: 'external_chosen_llm_interface_only',
    supersedes: 'The legacy reference rule that the model only composes presentation while app policy owns programming numbers.',
    replacement: 'The selected LLM authors programming and synthesis. Socius supplies durable facts, reference, deterministic calculations and validated operations.',
    preserved: 'Legacy internal generation, historical reference/policy snapshots, accepted plans and athlete records remain unchanged.' },
  safetyBoundary: [
    'General wellness and athletic development only. Do not diagnose, treat, rehabilitate, predict injury or claim to prevent disease or injury.',
    'Stop or adjust for sharp or escalating pain, swelling, loss of position or unsafe technique; do not progress through these signs.',
    'Stop training and seek appropriate medical guidance for chest pressure, unusual or extreme shortness of breath, dizziness, confusion, extreme fatigue or a fast or irregular heartbeat.',
    'Acute injury, loss of function, neurological symptoms, clinician restrictions, suspected disordered eating or low energy availability leave the coaching scope.',
  ],
  principles: [
    'Begin with current saved goals, athlete requirements, training history, constraints, equipment, schedule and preferences. This reference creates no athlete requirement.',
    'Prioritize the largest meaningful gap against the athlete goals when comparable evidence and validated targets support that comparison. Otherwise state the missing evidence and avoid false precision.',
    'Follow the saved plan unless current evidence justifies a proposed change. Distinguish accepted sessions, historical plans and unsaved proposals explicitly.',
    'The selected LLM gives a specific session with its stimulus, rationale, expected quality and stop or adjustment criteria; Socius retrieval itself generates no session.',
    'Use source timestamps, coverage and freshness. Missing, stale, unreviewed or estimated evidence is not proof that an activity did not occur.',
    'Progress a small number of meaningful variables while preserving movement quality and recovery. Prefer a simple session the athlete can execute.',
    'Treat wearable readiness as advisory evidence alongside symptoms, performance and athlete feedback, not an automatic prescription or plan replacement.',
    'Do not treat inherited numerical targets as revalidated or general guidance as an individualized medical assessment. A proposal remains unsaved until a separately authorized operation succeeds.',
  ],
  domains: {
    assessment: [
      'Identify the goal, relevant capacity and comparable measurements before ranking a gap. Distinguish measurement quality, date and testing conditions.',
      'Separate training stimulus from test performance. Ask for material missing constraints or requirements instead of inferring durable facts.',
    ],
    strength: [
      'Match exercise selection, effort and progression to the intended strength adaptation, current capacity and available equipment.',
      'Preserve technical quality and account for accumulated work. State why a progression or reduction serves the session stimulus.',
    ],
    power: [
      'Place priority explosive work where the athlete can preserve speed and quality. Avoid adding fatigue that defeats the intended output.',
      'Choose task-relevant movements and stop or adjust when quality falls; do not assume every athlete needs the same power priority.',
    ],
    conditioning: [
      'Distinguish aerobic development, repeated high-intensity work and strength endurance by the intended adaptation and execution quality.',
      'Fit conditioning around the athlete goals and priority work; account for its fatigue rather than using a fixed universal hierarchy.',
    ],
    recovery: [
      'Use recent workload, sleep, symptoms, athlete feedback and stored recovery with their dates and limitations.',
      'Explain any evidence-based adjustment to the saved plan. Stale wearable data alone cannot establish current readiness.',
    ],
    isometrics: [
      'Apply only when relevant to the goal or saved athlete requirement. This guidance mandates no daily cadence, weekly frequency or universal dose.',
      'A brief low-fatigue hold in preparation should support subsequent priority work. Place harder or longer holds after priority work or on an easier day when appropriate; count their training cost.',
      'Specify position, purpose, sets, hold duration per side where relevant, effort or load, recovery and stop criteria. Duration alone does not identify an isometric exercise.',
      'Count existing holds and distinguish positions and protocols. Review symptoms, movement quality, priority performance and next-day response before progressing one variable.',
      'Stop for pain or loss of position. Reduce or move work that interferes with the session stimulus. Do not promise acute performance, injury prevention or long-term outcomes.',
    ],
  } satisfies Record<Domain, string[]>,
}

const previousPublication = {
  ...legacyPublication,
  version: PREVIOUS_COACHING_REFERENCE_VERSION,
  review: {
    ...legacyPublication.review,
    interfaceReviewedAt: '2026-11-23',
    scope: 'Review of goal assessment, block focus, High/Low scheduling, dosing, progression and monthly review guidance. Numerical references describe published evidence within its stated scope.',
  },
  provenance: [
    ...legacyPublication.provenance,
    { sourcePath: 'app/lib/coach/coaching-programming-guide.ts', sourceVersion: PREVIOUS_COACHING_REFERENCE_VERSION,
      role: 'goal_driven_programming_and_review' },
  ],
  supersession: {
    ...legacyPublication.supersession,
    supersedes: 'The earlier external publication as the default reference. It remains available by its exact version.',
  },
  principles: [
    legacyPublication.principles[0],
    'Prioritize the trainable gap with the best expected contribution to the athlete’s goal within their available time and training capacity. State the evidence and the main uncertainty.',
    ...legacyPublication.principles.slice(2),
  ],
  programmingGuide: COACHING_PROGRAMMING_GUIDE,
  domains: {
    ...legacyPublication.domains,
    strength: [
      ...legacyPublication.domains.strength,
      'Track strength by the trained lift and its load, execution and effort. Track hypertrophy dose by attributable weekly working sets for the target muscle and review the relevant size outcome separately.',
      'For supported muscle groups, four fractional weekly sets is a pooled low-volume growth reference. The ACSM position stand uses about ten weekly sets per muscle group as a general growth reference. Explain the counting method and adapt the starting dose to the athlete.',
      'Maintenance dose depends on the quality, recent training and what is held constant. Retain goal-relevant exposure and confirm maintenance through comparable outcomes.',
    ],
  },
}

const assessmentPublication = {
  ...previousPublication,
  version: ASSESSMENT_COACHING_REFERENCE_VERSION,
  review: {
    ...previousPublication.review,
    interfaceReviewedAt: '2026-12-03',
    scope: 'Adds comparable assessments, maximal-strength loading and progression guidance, and an optional bench-volume trial. Examples are not default prescriptions.',
  },
  provenance: [
    ...previousPublication.provenance,
    { sourcePath: 'app/lib/coach/external-coaching-reference.ts', sourceVersion: ASSESSMENT_COACHING_REFERENCE_VERSION,
      role: 'comparable_assessment_strength_progression_and_optional_bench_volume_trial' },
  ],
  programmingGuide: {
    ...COACHING_PROGRAMMING_GUIDE,
    steps: COACHING_PROGRAMMING_GUIDE.steps.map(step => step.id === 'assess_goals' ? {
      ...step,
      instructions: [
        ...step.instructions,
        'Use a recent comparable 1RM or labeled credible e1RM. A clean lift-specific 7–8RM is a rough heavy-load proxy, not an exact percentage. Prescribe reps separately. With no usable baseline, propose a safe submaximal assessment. Avoid max estimates from other variations or one velocity reading.',
        'For jumps log variant, warm-up, surface, rest, method and attempts. Use the named protocol’s attempt count and scoring. Keep practice separate.',
        'For sprint comparisons, show each observed time with its distance, units and timing method. Record start and conditions. Label projections and never score them as measured finishes. Jumps and bar speed cannot establish sprint gains.',
        'Keep changed or undocumented results visible and do not merge their trends or award a cross-method personal record without verifying comparability. For changed methods, establish a new baseline or test the methods side by side.',
      ],
    } : step.id === 'set_build_and_maintenance_dose' ? {
      ...step,
      instructions: [
        ...step.instructions,
        'Default maximal-strength main sets to 80% or more of a current 1RM or credible e1RM. Use the block, rep target and readiness. Warm-ups, deloads, technique and rep-capacity work are not held to that floor. Explain exceptions.',
        'Optional 3–7 bench volume trial: replace, rather than add to, existing bench volume. Keep a separate heavy exposure with full rests and submaximal test-load practice as appropriate.',
        'Start one bout at about 65% of current or estimated 1RM. Do 3, 4, 5, 6, 7 reps with 15 seconds between sets. Use safeties or a spotter. Stop before missed reps or form loss. Increase slightly after 25 clean reps with 1–2 in reserve. Reduce or remove if heavy work or recovery suffers.',
        'Judge fixed-load capacity with a fresh baseline and fresh retest at the same load after about four weeks. Match rep standards and conditions. Ladder completion and bar speed are context, not substitutes for clean reps.',
      ],
    } : step.id === 'progress_from_evidence' ? {
      ...step,
      instructions: [
        ...step.instructions,
        'Compare recent reliable velocity at matching lift, load, technique, range, device and velocity metric. Account for order and fatigue. If rep quality, RPE or reserve, recovery and velocity agree and the plan allows, propose a small increase in one variable and cite the evidence.',
        'Show any disagreement between velocity and athlete feedback. If the athlete still feels off, hold or reduce. If they feel better and comparable warm-ups agree, offer a small optional increase with a stop rule. Never override symptoms or progress on one reading. If velocity is missing, use effort, technique and recovery.',
      ],
    } : step),
    sources: [
      ...COACHING_PROGRAMMING_GUIDE.sources,
      { title: 'Laurent et al. (2016), 3–7 bench press training', url: 'https://www.sciencedirect.com/science/article/pii/S0765159716300296',
        scope: 'Eight-week bench 1RM trial at 70% 1RM. It did not test fixed-load rep endurance or hypertrophy. The conservative start and four-week review are coaching choices.' },
    ],
  },
}

const cardioPublication = {
  ...assessmentPublication,
  version: CARDIO_COACHING_REFERENCE_VERSION,
  review: {
    ...assessmentPublication.review,
    interfaceReviewedAt: '2026-12-09',
    scope: 'User-supplied cardio chart.',
  },
  provenance: [
    ...previousPublication.provenance,
    { sourcePath: 'app/lib/coach/external-coaching-reference.ts', sourceVersion: CARDIO_COACHING_REFERENCE_VERSION,
      role: 'assessment_and_cardio' },
  ],
  supersession: {
    scope: assessmentPublication.supersession.scope,
    supersedes: 'Only the default selection.',
    replacement: 'The selected LLM authors programming. Socius validates operations.',
    preserved: 'Legacy generation, accepted plans and history.',
  },
  domains: {
    ...assessmentPublication.domains,
    conditioning: [
      'Distinguish aerobic, high-intensity and strength-endurance work. Protect priority work from fatigue.',
      'Optional user-supplied heuristic. D = run meters. Cal = console calories, M/F = chart columns. Row/SkiErg: 1.25 × D m or cal M 0.09 × D, F 0.065 × D. BikeErg: 2.5 × D m or 0.10 × D cal. Air Bike cal: M 0.075 × D, F 0.055 × D. Round cal to whole numbers, halves up.',
      'Air Bike for 100 m: 8/6 cal (M/F). For 400 m: Row/SkiErg 500 m or 36/26 cal, BikeErg 1,000 m or 40 cal, Air Bike 30/22 cal.',
      'Unvalidated conversions. Match work time and RPE. Log actual modality. No substitute for sprint/jump skill or measured run results. Cal do not estimate WHOOP or daily burn.',
    ],
  },
}

const currentPublication = {
  ...cardioPublication,
  version: COACHING_REFERENCE_VERSION,
  review: {
    ...cardioPublication.review,
    interfaceReviewedAt: '2026-12-12',
    scope: 'Cardio chart and isometric demos; not an evidence review.',
  },
  domains: {
    ...cardioPublication.domains,
    isometrics: [
      'Use only when relevant; mandates no daily cadence, weekly frequency or universal dose. Brief easy holds may prep; put taxing holds after priorities or on easier days.',
      'Specify position, purpose, sets, time/side, effort, rest and stop rules. Count existing holds. Progress one variable after checking symptoms, form, performance and next-day response.',
      'Stop for pain or lost position; move or reduce work that interferes. No performance or injury-prevention promises.',
      'Optional yielding holds (not max intent): split-squat hold, supported single-leg calf hold, Copenhagen plank, single-leg hamstring bridge hold.',
      'Demo: 2 × 30 seconds; side, rest, frequency and load unstated. Not a default dose. https://www.instagram.com/reel/Ddi-1Q3uNVW/',
    ],
  },
}

type Publication = typeof legacyPublication & { programmingGuide?: typeof currentPublication.programmingGuide }
type PublishedReference = { publication: Publication; contentHash: string }

// Hash exact UTF-8 JSON.stringify bytes (in publication insertion order), not a
// platform's display formatting. The complete-publication and returned-view
// hashes have different scopes so a subset never masquerades as the full text.
export function coachingReferenceHash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex')
}
const publications = new Map<string, PublishedReference>()
for (const publication of [legacyPublication, previousPublication, assessmentPublication, cardioPublication, currentPublication]) {
  publications.set(publication.version, { publication, contentHash: coachingReferenceHash(publication) })
}

function publicationPointer({ publication, contentHash }: PublishedReference) {
  return { status: 'available' as const, tool: 'get_coaching_reference', version: publication.version,
    contentHash, hashAlgorithm: 'sha256_utf8_json_stringify_v1', hashScope: 'complete_publication',
    reviewedAt: publication.review.interfaceReviewedAt, sourcePath: 'app/lib/coach/external-coaching-reference.ts' }
}

export function coachingReferencePointer(version = COACHING_REFERENCE_VERSION) {
  const entry = publications.get(version)
  if (!entry || entry.publication.review.status !== 'reviewed') {
    return { status: 'unpublished' as const, tool: 'get_coaching_reference', requestedVersion: version, reference: null }
  }
  return publicationPointer(entry)
}

export function readCoachingReference(input: unknown) {
  const params = input === undefined ? {} : input
  if (!contextObject(params) || Object.keys(params).some(key => !['version', 'domains'].includes(key))
    || ('version' in params && (typeof params.version !== 'string' || !publications.has(params.version)))) {
    throw new CoachingContextError(400, 'Only a published version and optional whitelisted domains are supported')
  }
  const requested = 'domains' in params ? params.domains : []
  if (!Array.isArray(requested) || requested.length > COACHING_REFERENCE_MAX_DOMAINS
    || requested.some(domain => typeof domain !== 'string' || !COACHING_REFERENCE_DOMAINS.includes(domain as Domain))
    || new Set(requested).size !== requested.length) {
    throw new CoachingContextError(400, 'Choose at most four distinct whitelisted domains')
  }
  const entry = publications.get(typeof params.version === 'string' ? params.version : COACHING_REFERENCE_VERSION)
  if (!entry || entry.publication.review.status !== 'reviewed') throw new CoachingContextError(503, 'Coaching reference is unpublished')
  const { publication } = entry
  const pointer = publicationPointer(entry)
  // Canonical publication order makes equivalent domain selections reproducible.
  const domains = Object.fromEntries(COACHING_REFERENCE_DOMAINS.filter(domain => requested.includes(domain)).map(domain => [domain, publication.domains[domain]]))
  const selected = { ...publication, domains }
  return JSON.parse(JSON.stringify({ ...pointer, selectedDomains: Object.keys(domains), availableDomains: COACHING_REFERENCE_DOMAINS,
    maxDomains: COACHING_REFERENCE_MAX_DOMAINS, selectedContentHash: coachingReferenceHash(selected), selectedHashScope: 'returned_reference',
    reference: selected })) as {
      status: 'available'; version: string; contentHash: string; selectedContentHash: string; selectedDomains: Domain[];
      availableDomains: readonly Domain[]; reference: Omit<Publication, 'domains'> & { domains: Partial<Record<Domain, string[]>> }
    }
}
