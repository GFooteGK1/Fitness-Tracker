# SociusFit Architecture Map

[ADR-0071](../decisions/ADR-0071-dashboard-and-chat.md) makes Today,
History and Nutrition viewers. Alfred and ChatGPT handle entry in conversation.

[ADR-0070](../decisions/ADR-0070-daily-notes.md) keeps owner-scoped
daily observations separate from check-in ratings and session revisions.
Today displays the latest ten for the current local day.

[ADR-0069](../decisions/ADR-0069-direct-weigh-in-and-today.md) lets the
model launch the complete Today widget with show_socius_today.
The global entry and local refresh remain app-only. Under the existing
Nutrition write gate, save_socius_weigh_in creates one owner measurement
per request UUID. Corrections and targets still require card confirmation.

[ADR-0065](../decisions/ADR-0065-chat-training-weeks.md) proposes a weekly
calendar for athlete-approved chat drafts. The MCP server verifies the owner.
Postgres pins one revision per week. Today reads the effective dates and keeps
supervised evidence separate. Monthly review reports chat sessions separately.

[ADR-0064](../decisions/ADR-0064-daily-programming-adherence.md) proposes an
append-only journal of actionable Today versions. The verified Today server
pins acceptance. The existing workout capture transaction links only explicitly
mapped events. Monthly review separates daily decisions from scheduled weeks.

Nutrition Trends and the owner coaching reader share the WHOOP cycle energy
projection in app/lib/whoop/cycle-energy.ts. It reads versioned physiological
cycles and derives kcal from stored kJ. Calendar-day nutrition and dated
weigh-ins retain their own time bases. The ChatGPT chart compares matched
cycles under [ADR-0066](../decisions/ADR-0066-matched-trends.md). See [ADR-0061](../decisions/ADR-0061-whoop-cycle-energy.md).

ADR-0058 defines the AI Ops Center source for authenticated MCP workout creates.
SociusFit compares the frozen intent, receipt and immutable revisions locally.
The proposed private journal exposes outcome and timing through a scoped replay
reader. Live enrollment requires a separately approved schema and owner binding.

The WHOOP token service coordinates renewal across scheduled sync, webhooks
and authenticated requests using the existing token row. See
[ADR-0067](../decisions/ADR-0067-whoop-renewal.md).

ADR-0047 gives WHOOP two ingestion paths into the existing canonical tables.
Daily and manual sync reconcile an overlapping, paginated range. A signed
owner-only webhook reads the exact changed sleep or recovery from WHOOP.
After saving recovery, it reads the linked cycle and saves a scored Day
Strain. Later strain changes rely on polling WHOOP.
Postgres preserves the newest retained provider version. Today can refresh
the saved WHOOP section on foreground without changing training guidance.
The receiver is off until its two server-side owner IDs are configured and
the WHOOP app registers the v2 endpoint.

ADR-0044 adds typed external workout/meal create and amendment adapters over the
installed capture RPCs, immutable revisions and receipts. ChatGPT remains the
operating interface; Socius supplies deterministic persistence and retrieval.
Four writes are default-off behind `SOCIUS_MCP_WRITES_ENABLED`; two owner record
and recovery getters require no UI. A prepared in-place correction-engine migration
preserves unchanged score/PR projections; workout corrections additionally require
`SOCIUS_MCP_ACTIVITY_CORRECTIONS_V2_ENABLED`. Revision-bound set velocity patches
preserve surrounding JSON and exact-leaf provenance. No grants, OAuth permissions,
photo bridge or paid model changes. External factual projection retains nested sets,
boolean VBT markers and readiness without changing numeric-policy evidence. Draft
publication is owner-approved; migration application, merge, deployment, activation
and real-data canaries require separate authorization.

ADR-0043 prepares an inactive external nutrition estimate receiver at
`/api/capture/external-estimates`. The existing native capture app hands an
image-bound UUID/time/hash to the chosen ChatGPT Shortcut action. Socius validates
strict JSON and deterministic totals, then a separately authorized RPC atomically
saves an unreviewed estimate draft plus immutable replay/readback receipt.
Consumption stays unknown; canonical totals do not change. The new flag is off
by default; prepared SQL is uninstalled, no issuer is supplied, and existing
camera pairing scope remains unchanged. Native source stays on its existing
branch and signed distribution/locked-phone acceptance require separate approval.

ADR-0042's separately gated fixed nutrition canary reuses owner Auth, private
Storage and existing extraction/settlement, with a permanent canonical commit
veto. Canary staging/paid dispatch and the normal pilot remain off; account and
runtime boundary evidence precedes live work. GET bypasses React/AuthProvider.

ADR-0040 records the original nullable WHOOP timing preparation and fixed owner
filter at existing sync upserts. Separately approved migration20261019154246 was
applied with old owner records and access preserved; PR98's exact candidate was
merged normally as de0b171. Its production deployment/runtime proof is tracked
separately. Other owners retain legacy mapper behavior; external recovery stays
conservative. Original SQL/scope artifacts are in `docs/proposals/recovery-timing-owner/`.

The owner-authorized reader exposes bounded provider facts and timing gaps.
[ADR-0068](../decisions/ADR-0068-whoop-local-day.md) dates scored sleep and
linked recovery by the local wake day. Strain uses the matching open cycle's
update. Today and draft preparation share the coaching context projection.
Legacy dates and sync times alone cannot establish current scores.

The private ChatGPT Today view uses the existing owner OAuth guard. ADR-0048
adds an explicit check-in save behind the MCP writes flag. `coach_daily_checkins`
keeps one answer set per owner and local date. ADR-0051 adds five exact 1–5
ratings and retains historical relative answers with their scale. Today and
`get_coaching_context` read the same saved answers. The athlete can check in directly
in Today or through chat. With owner check-ins enabled, the read-only
`start_socius_morning_check_in` tool takes no arguments and links to Today.
It returns the questions and rating scale for chat and voice. The app still
supplies the local offset privately. Only `save_socius_today_check_in` writes
ratings after an explicit save request. Today verifies the saved ratings by reading the
local day again. Only an explicit combined save and draft request can start
a chat handoff from the form. The chosen LLM owns draft authoring.

Under [ADR-0063](../decisions/ADR-0063-reviewed-training-in-chat.md), the
Today card shows the local accepted schedule first. Chat can accept an
eligible reviewed proposal and record actual work through the existing
supervised resource and ownership checks. A linked completion uses the
reviewed transaction and a verified workout receipt. The monthly review
keeps set coverage, exposure and evidence of goal improvement separate.

ADR-0054 and ADR-0056 store validated Today recommendations in the owner’s
local-day check-in row behind the MCP writes flag. A normal request for today's
session saves it. Explicit previews use the read-only tool. An athlete-requested
edit conditionally replaces the current draft and records the athlete's feedback
with that revision. Today confirms the exact draft through the normal read path.
Changed check-in answers clear the associated draft and edit history.

Saved WHOOP values include source dates and the comparison with a
qualifying earlier score. Today checks for newer saved readings while the WHOOP
card is visible and expanded. Provider timestamps inform the dashboard's
local-day labels. Check-in guidance does not use those values. The latest
completed workout appears in a collapsed card and groups saved sets.

History uses owner-scoped reads for training totals, workout mix, recent
personal records, and past workouts. Its date picker opens on the latest saved
workout when available. The inline Activity card also shows logged meals. Nutrition
reads macro totals and current targets while its tab is visible. Meal creation and
correction use the existing chat capture and receipt paths.

ADR-0041 adds the separately approved owner-only cron GET: the existing bearer
secret is checked before privileged work; only an existing fixed-owner connection
can reach incremental sync. GET is no-store. POST retains its authorization checks.
`vercel.json` schedules hourly reconciliation. ADR-0047 extends the provider window while retaining
health/date mappings and the manual sync entry point. Code release and actual scheduled retention
have distinct acceptance gates; neither follows merely from synthetic tests.

`get_coaching_context` exposes factual owner context through MCP; the cookie
context route shares that reader. `get_coaching_reference` adds a versioned,
repository-backed qualitative playbook and a small pointer in factual context.
`get_monthly_training_review` reads the authenticated athlete's local calendar
month. It reports follow-through for accepted training sessions and logged
resistance sets and reps by muscle and week. The report preserves partial
weeks, missing evidence and unknown logging coverage. Its population reference
describes logged exposure and cannot establish individual progress. Both
readers use the existing owner-scoped database client. For linked reviewed
sessions without optional tails, the review compares bilateral working sets
with the latest reports by execution, activity, side and set number. A missing
report stays unknown. An accepted baseline reference alone cannot prove a
dated comparison on the same protocol, unit and measurement method.
[ADR-0053](../decisions/ADR-0053-chat-coaching-profile-updates.md) adds a gated
chat read and save for goals, training restrictions, equipment and movement
preferences. The authenticated owner saves one declaration at its reviewed
revision through the canonical coach-memory writer. A private receipt binds
exact retries to the saved revision. Fresh draft evidence reads those same
declarations. Accepted plans retain their original snapshots.
ADR-0049, ADR-0050 and ADR-0052 define one owner-only daily drafting workflow. The prepare
tool fixes a 28-day evidence window and includes the saved check-in, confirmed
goals and constraints, and reviewed playbook. Today and the draft read the same
explicit safety holds independently of weekly plan replacement eligibility. The
selected LLM authors one training, recovery or rest draft. The display tool verifies fresh evidence and
draft structure before returning an inline card. Both tools are read-only.
The standalone web coach directs daily authoring requests from the pilot owner
to the same SociusFit chat workflow.
An additive external metrics/assessment view retains owned strength source sets,
storage timestamps, estimate labels and unknown protocol/capture information.
It references existing bounded observation series with transformation labels;
internal evidence selection/calculators remain unchanged. See
`docs/plans/socius-metrics-assessments-read-2026-10-19.md`.
The selected LLM authors programming. Reference creates no athlete requirements;
it reuses the existing authorization and performs no domain queries or writes.
See `docs/plans/socius-coaching-reference-read-2026-10-19.md` for the bounded
publication/hash contract. The owner-pilot connection was
separately deployed and an actual partial read verified on October19. Request-local
signature, issuer, audience, client, owner and active-grant checks remain required.
Native consent uses the provider's saved-consent relay. ADR-0038 retains the
broader-rights owner credential and unattested original-resource limitations.
Refresh lifecycle and a usable fresh-browser answer are not yet qualified.
The current connection checkpoint is documented in
`docs/verification/llm-coaching-context/connection-commit-checkpoint-2026-10-19.md`.

The accepted target is one user plane in the chosen LLM, which creates programming;
Socius owns durable context, deterministic calculations and validated operations.
Existing embedded programming is legacy behavior to retire through separate
reviewed releases while preserving historical plans and completion links. No
production authoring behavior is disabled by the goal record. ADR-0039 and
`docs/plans/socius-durable-context-goal-2026-10-19.md` record the boundary and ordered
acceptance gates. The external workout adapter was merged in PR91 and its
actual owner read accepted on October19; PR92 records that acceptance.
Other domains' storage, exposure and populated-record evidence differ.

> **Purpose**: This document provides a comprehensive map of how features, components, and systems are interconnected in the SociusFit application. Use this to understand the impact of changes before making modifications.

## 🏗️ **High-Level Architecture Overview**

First-review setup creation/correction now uses atomic canonical memory writes
bound to exact latest declarations and current owned program/base/designation.
Sorted key locks plus latest-row FOR UPDATE NOWAIT fence lifecycle changes and
avoid waiting behind ordinary row-first corrections. A separate immutable owned
request ledger preserves saved/no-write historical proof. Four private no-store
authenticated routes and durable browser recovery connect this to the root;
shared actor/program coordination excludes either kind of unresolved request.
Missing declarations stay blank, editing invalidates prepared facts/week state,
explicit cancellation protects unsaved edits, and program paging retains selection.
Bounded local/independent evidence:
docs/verification/programming-quality/first-reviewed-setup-save-2026-10-05.md.
Complete consecutive root flow and real Auth/native tabs/backend contention remain
open; new migration remains uninstalled. This adds no enrollment/numeric authority.

First-review root identity/recovery/preview has bounded local and independent
qualification. Owner metadata retains the linked original proposal key while
reviewer metadata redacts it. Current designation allows explicit owner review;
issuance and athlete acceptance stay separate. Local recovery remains visible
when discovery fails, with account fencing and StrictMode initialization.
Read-only preview uses the owned complete compiler and writes no lifecycle rows.
The full setup-to-acceptance interface and actual Auth/native-browser proof remain
open. Current bounded evidence:
docs/verification/programming-quality/first-reviewed-root-identity-recovery-2026-10-05.md.

First-review current setup now has a pure owner-only no-store GET, strict
declaration seed and structured goal/daily-time/equipment/constraint editor.
It uses latest saved declarations, never old plan facts; factsLoaded:false is
an explicit unloaded state. Missing/stale declarations require correction.
The legacy history is preserved through disposable SQL profile confirmation.
Trust-center conversion is explicitly reviewed or already-versioned only;
ordinary legacy formats are retained. Root integration, durable setup correction
recovery and real Auth/browser remain open. Bounded current evidence:
docs/verification/programming-quality/first-reviewed-current-setup-2026-10-05.md.

First-review browser recovery and blank-week authoring are now locally qualified
under ADR-0036. One exclusive actor/program UI action wrapper protects pending
reservation through getter verification/archive/removal, with no retained-request
resend. The shared complete-week editor can create explicit incomplete first
sessions and monitoring protocols without copying legacy dose/history. Ordinary
same/next types and dispatch are unchanged. Current setup/root workflow wiring,
native multi-tab and real Auth/PostgREST/browser proof remain unfinished. Evidence:
docs/verification/programming-quality/first-reviewed-browser-authoring-2026-10-05.md.

First-reviewed onboarding is being added under ADR-0036 for an existing legacy
accepted base. Bounded program/candidate/owner-only profile navigation now uses
private summary helpers, authenticated paginated getters and three private
no-store GET routes. Discovery grants no designation, enrollment or write
authority. Owners retain history after revocation/acceptance; reviewers see only
current first-review scope. The new 20261005172408 workspace migration is an
uninstalled draft. Full mobile setup/draft/review/acceptance screens and real
Auth/PostgREST/browser qualification remain unfinished. See current discovery
evidence in docs/verification/programming-quality/first-reviewed-workspace-2026-10-05.md.

The first-review transition supports a legacy
accepted rolling week and an explicit non-adjacent target. Separate private
operator-versioned first-review designation has no enrollment or acceptance
authority by itself. First-window/profile confirmation and fresh execution-root
contracts preserve authenticated facts and leave unreported prior work unknown.
Separate candidate/decision primitives and a first preparer are drafted, with
bounded complete legacy/target review and immutable historical receipts. Fresh
factual projection is built separately with current intent/assessments/history,
ordered baseline evidence, explicit first-only capture and reviewed-only finite
domain validation. Immutable owned profile snapshots and authenticated exact
confirmation now connect pinned fresh facts to preparation and SQL. Getter-only
receipt recovery leaves absence unresolved; current direction dates and bounded
profile facts replace legacy copying. Browser parsing is separate from server
hashing. Saved reviewed setup v2 now carries per-day time and explicit equipment
resolution with retained original prose through profile/candidate/SQL checks.
Automatic setup does not flatten v2; the trust read model displays daily limits.
Candidate submission/decision now have exact immutable actor-scoped closure and
saved-result recovery; first issue closure reuses the existing registration fence
before lineage, preserving its lock order. Historical getters stay pure and absent
receipts unresolved. Local tests and independent review qualify this slice.
The full onboarding setup editor and real Auth remain required. Full APEX
qualification, guarded issuance, atomic lineage/anchor
acceptance and UI/runtime integration are still required.
Profile preparation/confirmation now also have exact owned closure/recovery,
private original-request binding and late-writer fencing; bounded local regression
and independent profile review pass. This does not establish full runtime acceptance.
Neither the 20261005120000 designation nor 20261005130000 candidate migration is
applied to retained/hosted storage. These draft primitives do not qualify the full
onboarding lifecycle.

The20261005155602 first-acceptance draft now binds protected registration and
issuance to exact first approval, and commits authenticated transaction proof,
legacy supersession, permanent lineage and the initial anchor atomically.
Reserved-ID and deferred content/manifest/history checks protect direct paths;
historical receipts survive later supersession and disabled authority. It creates
no enrollment. Server review/issuance/separate acceptance factories now compose
the protected SQL with exact pending recovery. New /api/coach/first-reviewed
execute/resolution/resolve and bounded candidate/profile reads reuse the existing
server kill switch; it grants no designation, enrollment or numerical authority.
Full-envelope profile-confirmation precheck preserves outer program identity;
public success payloads require exact resource/request binding. Approved private
source packets remain internal. Bounded service/handler/disposable-SQL evidence
and independent review are in first-reviewed-services-http-2026-10-05.md.
Complete UI, real Next/Auth/PostgREST/browser and concurrent-backend acceptance
remain required; this draft is also uninstalled on retained/hosted storage.

Supervised programming has local review authority and lifecycle enforcement
(ADR-0035): immutable enrollment/candidates/decisions, bounded reviewer reads,
exact approved registration and permanent-lineage SQL guards through acceptance,
execution and disabled receipt recovery. The private issuer retains original
draft input and recompiles against owned source without per-week registry edits.
Independent review and disposable SQL/adapter checks pass. Supervised migrations
through `20261003150403` are applied to retained local PostgreSQL only;
hosted application is not established by this work. Closed `i40.17.3` connects `/program/supervised`, a read-only
compilation preview, exact immutable candidate/decision/issuance requests and
scoped shared reviewed HTTP runtime. Dedicated supervised capability defaults off;
owned resource lineage prevents nonpilot numerical access. Owner-scoped local
recovery navigation survives reviewer revocation. Migration20260930040000 adds
resource classification; this and workspace migration20260930030000 are
applied locally. Migration20261003134727 adds immutable
submit/decision no-write fences and scoped reuse of the existing issuance fence.
Explicit resolve and pure resolution endpoints bind the exact original pending
envelope. Saved results win; verified archives precede browser pending release.
Local Auth/PostgREST, six real contention schedules, two browser component cycles
with final preservation, and revoked original-receipt recovery are independently
accepted under closed `i40.17.4`. Full Next authentication, named athlete/base,
coaching suitability and exact scoped release/rollback remain in `i40.17.5`.
See `supervised-pilot-release-packet-2026-10-03.md`; global policy remains off.

Reviewed session schema 3 adds effort-led repetitions and a contiguous optional
tail, including that work's preparation/transitions while retaining final logging.
Compiler/read/display preserve the full estimate and separately disclose required
time; estimates are never repetition caps or guaranteed fit. Schema 1/2 snapshots
stay unchanged. Report schema 2 stores independent nullable actual RIR without
deriving it from RPE; legacy reports and pending requests retain their exact shape.
Migration20260929010000 now supports schema3 in the verified retained local DB,
preserves existing data and projects effort-led sets as strength work. The real
local Auth/PostgREST lifecycle passes45 checks. Actual Next/browser next-week
proposal, acceptance, RIR correction and optional omission now pass20 fresh
readback checks; Fitness-Tracker-u5l.11.1 is closed after independent review.
Saved actual rows show RIR separately from RPE. See ADR-0033, ADR-0034 and
`effort-rir-storage-2026-09-29.md`. No hosted migration or numerical activation.

Reviewed load trials now require an explicit source/dose/week reconciliation
before registration. Dated owned evidence, exact base/target content and separate
session/week reviews survive in the immutable packet. Historical readback exposes
a verified browser-safe explanation without current eligibility reevaluation.
See ADR-0032 and `c2r-week-reconciliation-2026-09-28.md`. The synthetic C2-R weekly
reference is approved; real local Auth/PostgREST/Next proof now passes. W5 is
closed after independent parent audit; see `w5-acceptance-audit-2026-09-28.md`.
Reviewed session schema2 preserves qualitative preparation recovery separately
from its time estimate. Compiler/read/display mark conditional fit explicitly;
schema1 fixed-rest content stays unchanged and actual-rest reports remain numeric
or unknown. Migration20260928090000 passed disposable storage verification and
was applied once to retained local storage with row-count/digest preservation;
it has not been applied to hosted databases by this work. See ADR-0031 and
`c2r-week-reconciliation-2026-09-28.md`. Numerical policy stays disabled.

Gated reviewed-proposal discovery uses only the trusted server registry and
owned saved rows. Detail readback verifies registration/base/target linkage and
stable revisions before displaying full before/after weeks. The proposal page
preserves exact issue/accept requests across reload and archives confirmed
identity before clearing. Explicit proposal resolution now recovers original
issued/accepted IDs or permanently closes an unissued/unaccepted request under
writer locks. Late registration/issuance/acceptance is fenced; target evidence
and the active base are preserved. Historical accepted targets are distinguished
from the current active pointer. Default registry remains empty/policy false.
Local browser lifecycle and actual Next auth/page verification now pass; see
`reviewed-next-auth-2026-09-28.md`, ADR-0030 and
`reviewed-proposal-resolution-2026-09-27.md`.

Explicit reviewed-session request resolution now recovers the original receipt
or creates an immutable no-write fence under writer locks. Delayed attempts
cannot commit after that fence. The browser archives the verified decision
before clearing pending state and restores actuals/feedback for deliberate
editing. Default capability stays false. See ADR-0030 and
`reviewed-request-resolution-2026-09-27.md`; subsequent proposal UI/browser and actual Next proof are recorded above.

Reviewed session GET resolves canonical execution with complete actual history,
latest report IDs, immutable snapshot validation and before/after freshness
checks. The gated session runner uses unknown actual defaults and append-only
corrections; full history is readable on completed sessions. Exact owner/session
pending requests are persisted before POST and recovered after reload without
new identities. Subsequent resolution, proposal UI and local browser verification
are complete; actual Next proof is recorded above. See `reviewed-session-ui-2026-09-27.md`.

Dedicated `/api/coach/reviewed` mutation routes compose strict authenticated
owner-bound request envelopes with the existing issuance, acceptance, set-report
and completion RPCs. They preserve exact request identities and return confirmed
results before any optional refresh. The actual route capability stays disabled;
readback, pending-request UI and local browser lifecycle are verified. Local
handler-to-PostgREST evidence: `reviewed-http-boundary-2026-09-27.md`.

`reviewed-proposal-issuer-server.ts` now composes trusted preparation/private
registration and owned ID-only issuance. Metadata-only owned recovery reuses a
saved registration without recompilation after source drift or response loss.
Uncertain outcomes retain request identity; exact known SQL rejections receive
separate review/conflict results. The default service has an empty registry and
numerical capability disabled. Local HTTP/UI integration is verified. Local proof:
`reviewed-server-issuance-2026-09-27.md`.

Reviewed execution continuity uses immutable `coach_reviewed_execution_slots`
associations to the original prescribed-session row. The plan's immutable storage
marker selects a complete owner-filtered effective view; missing mappings never
fall back to partial rows. Source version3/schema2 binds and verifies exact roots,
date and full prescription. Unchanged begun/completed work survives repeated
same-week replacement without duplicating actuals or receipts. Runtime/evidence
readers resolve canonical IDs; writers check current active-plan membership.
Explicit next-week transitions copy only the profile start date, advance an
adjacent window/sequence, require an already matching trusted recipe and create
fresh roots. Prior history stays unchanged; unresolved begun work rejects.
HTTP/UI issuance remains open. Local proof: `reviewed-next-week-transition-2026-09-27.md`
and `reviewed-execution-continuity-2026-09-27.md`; numerical activation stays off.

`reviewed-proposal-registration.ts` prepares a server-only exact week/source packet
with revision/setup/intent bindings and an exclusive lifecycle/local-day deadline.
The preparer performs no writes. A separate service-only database registration
reserves proposal/plan IDs; ID-only issuance and exact-content acceptance support
same-week revisions locally. Pending and accepted uniqueness are separate.
Begun execution and next-week reconciliation use the continuity contract above;
HTTP/UI integration remains open. See
`reviewed-proposal-transactions-2026-09-27.md`. No numerical activation.

`reviewed-movement-eligibility.ts` reconciles trusted recipe identities and exact
equipment requirements against the canonical catalog. Fourteen passive reviewed
identities remain outside default generation. No load/protocol equivalence is
inferred; neutral running coverage stays unspecified. Authenticated reviewed
source binding version 2 includes the reviewed catalog version. Unchanged version-3
completion alone enables reviewed identity normalization while retaining raw names.

Factual evidence has two bounded consumers: `buildPerformedWorkContext` retains
16k record characters for chat; `buildPerformedWorkEvidence` allows8M for internal
reviewed compilation and is rejected by the chat renderer. The same projection
retains actual fields and fails incomplete beyond either bound. Real local full-
week readback preserves105 actual reports across five reviewed sessions.

Reviewed completion now has a separate local RPC `complete_reviewed_session`.
It verifies latest set IDs and saves one canonical workout/snapshot/receipt with
the session check-in atomically. Actual per-set evidence survives factual-context
readback; missing reports never become performed targets. See the September27
`reviewed-completion` verification receipt. Existing reviewed proposals remain
fenced. No HTTP completion route or numerical activation is enabled.

Reviewed sessions have a local SQL storage contract with exact dated parent-plan
correspondence. `reviewed-set-report.ts` and `record_reviewed_session_set` preserve
actual set/side/revision, effort, rest, load and optional rep velocity provenance
in owner-only `coach_reviewed_set_reports`. Corrections append; each write advances
context revision and raw versions enter authenticated source binding. Old reviewed
proposal and completion paths are fenced until atomic integration is complete.
Only the synthetic local database has received this migration.

`reviewed-week-context-server.ts` now binds complete reviewed rolling weeks to
authenticated current source/profile reads. The server fixes all authority;
the caller selects only an ID. Deep snapshotting precedes authentication awaits.
Real loopback correction invalidation and owner isolation are verified. This
remains read-only and non-persistable; atomic acceptance is still required.

`buildReviewedRollingWeeklyPlan` now produces dated lossless reviewed sessions.
Browser-safe `reviewed-session-contract.ts` and `reviewed-week-plan-contract.ts`
validate read shape/time/window/source correspondence; `decodeCoachWeeklyIntent`
dispatches historical formats. Weekly GET, program displays and authenticated
base reads recognize the new format. No reviewed generation route, SQL
persistence, legacy set-signal conversion or acceptance is enabled. The standard
serializer rejects reviewed prescriptions in both session arrays. Database
storage requires an explicit future contract extension; read validation grants
no numerical authority.

W5 numerical-policy preparation: `app/lib/coach/initial-dose-policy.ts` is a pure,
offline-only validator of trusted reviewed options under `initial-dose-0.2.0`.
`offline-reviewed-session.ts` now lowers registered options through shared
session-composer prescription fields and an explicit program-validator path.
Its distinct output cannot be persisted as a weekly session; default live
validation rejects reviewed-option load anchors. Ordered preparation is bound
to the reviewed recipe. Timing and whole-week fit remain unverified. No route
calls this compiler and it grants no authenticated/live numerical authority.
See ADR-0021 and the policy0.2 review/freeze record for this boundary.

`reviewed-dose-context-server.ts` adds authenticated owned source readback and
trusted-registration comparison before offline compilation. It reuses canonical
history, preserves raw contradictory context, checks current setup/base and
context revisions, and rejects incomplete reads, clock skew and source drift.
This read-only seam is verified against local Auth/PostgreSQL; no live route
wiring or numerical-plan persistence is enabled.

`offline-reviewed-week.ts` compiles a complete trusted reviewed week into its own
non-persistable format. It retains typed ordered preparation, ramps, work,
monitoring and recovery; derives time totals; checks the exact profile/context,
reviewed schedule and declared equipment; and records changed exposure spacing.
The developmental fixture covers all five sessions and the Tue/Wed swap, with
a 75-minute Saturday. Some movement/equipment identities remain case-local.
This format does not alter default rolling-week generation or grant canonical
coverage/catalog eligibility, authenticated acceptance or saved-plan schema.

```
┌─────────────────────────────────────────────────────────────────┐
│                        SociusFit App                            │
├─────────────────────────────────────────────────────────────────┤
│  Frontend (Next.js 15)     │  Backend (API Routes)             │
│  ├─ Authentication System  │  ├─ Auth APIs                     │
│  ├─ Profile Management     │  ├─ Profile APIs                  │
│  ├─ Dashboard              │  ├─ Dashboard Stats               │
│  ├─ Food Tracking          │  ├─ Meal APIs                     │
│  ├─ Workout Tracking       │  ├─ Workout APIs                  │
│  └─ Shared Components      │  └─ Utility APIs                  │
├─────────────────────────────────────────────────────────────────┤
│                    External Services                            │
│  ├─ Supabase (Database + Auth)                                 │
│  ├─ Anthropic + OpenAI via app/lib/llm (AI Analysis)           │
│  └─ Vercel (Hosting + Deployment)                              │
└─────────────────────────────────────────────────────────────────┘
```

## 🔐 **Authentication System**

### Selected photo review

`/capture/photos` sends an explicitly approved image to
`/api/meals/photo-drafts`, which first uses GPT Decisions screening with explicit
OpenAI consent. Food candidates continue through the Socius vision analyzer to an
owned `activity_drafts` record; non-food and uncertain results stop in the request
ledger without a draft. Corrections use the photo-draft revision boundary;
acceptance or dismissal uses `/api/capture/drafts`. Only atomic acceptance writes
canonical nutrition. Photo bytes are transient; no storage upload is enabled.
The existing capture-v2 pause applies. See ADR-0030 and ADR-0031 for recovery,
screening thresholds, consent and release scope.

### Prepared owner nutrition pilot

The separately prepared `/capture/nutrition-pilot` and `/api/meals/photo-pilot`
are disabled by a literal code gate. Their owner workflow retains a private,
decoded JPEG derivative, reserves one screening/estimation attempt, and uses
existing atomic capture operations to create an explicitly unreviewed estimate.
`app/lib/nutrition/photo-pilot-tool.ts` prepares bounded verified-principal reads
and revision-safe correction; it is not registered with production MCP. SQL is
preparation-only under `docs/migrations/nutrition-photo-owner-pilot.sql` with a
second literal disabled gate. Retention, deletion, storage permissions, credential
reuse, paid-call bounds and activation remain pending. See ADR-0042.

### Opt-in Camera-close bridge

`/capture/camera` pairs a revocable native capability. The companion's separate
fresh Photos checkpoint and durable queue call `/api/capture/camera/photos` and
status with stable request identities. `camera_photo_request` derives the owner
from the hashed capability, admits one provider attempt and atomically creates
only a review draft. GPT screening and Socius analysis reuse the selected-photo
seams. Explicit web acceptance remains the canonical nutrition boundary.
`camera_photo_device_control` handles owner setup/revocation; sign-out revokes
before session cleanup. No photo persistence is enabled. This bridge is off by
default and is not released. See ADR-0032 for limits and native/host qualification.

### **Core Components:**
- **AuthContext** (`app/lib/auth/AuthContext.tsx`) - Central auth state management
- **Supabase Clients** (`app/lib/auth/supabase-*.ts`) - Database connections
- **Protected Routes** (`app/components/auth/ProtectedRoute.tsx`) - Route guards

### **Pages & Forms:**
```
Authentication Flow:
├─ Sign Up (`app/auth/signup/page.tsx`)
│  └─ SignUpForm (`app/components/auth/SignUpForm.tsx`)
├─ Sign In (`app/auth/signin/page.tsx`)
│  └─ SignInForm (`app/components/auth/SignInForm.tsx`)
├─ Auth Callback (`app/auth/callback/route.ts`)
└─ Onboarding (`app/onboarding/page.tsx`)
   ├─ BodyMetricsForm (`app/components/profile/BodyMetricsForm.tsx`)
   └─ GoalsSelection (`app/components/profile/GoalsSelection.tsx`)
```

### **API Routes:**
- `/api/profile/onboarding` - Complete profile setup

_(Auth itself is handled client-side via Supabase in `AuthContext`; there are no `/api/auth/*` route handlers.)_

### **Dependencies:**
- **Database**: `user_profiles` table in Supabase
- **External**: Supabase Auth service
- **Types**: `app/lib/auth/types.ts`

### **Impact Analysis:**
⚠️ **High Impact**: Changes to AuthContext affect ALL protected pages
⚠️ **Medium Impact**: Changes to auth forms affect user onboarding flow
⚠️ **Low Impact**: Changes to individual auth pages are isolated

---

## 👤 **Profile Management System**

### **Core Components:**
```
Profile System:
├─ Profile Page (`app/profile/page.tsx`)
├─ Body Metrics Form (`app/components/profile/BodyMetricsForm.tsx`)
├─ Goals Selection (`app/components/profile/GoalsSelection.tsx`)
└─ User Menu (`app/components/UserMenu.tsx`)
```

### **API Routes:**
- `/api/profile` (GET/PUT) - Fetch/update user profile
- `/api/profile/onboarding` (POST) - Complete initial setup

### **Data Flow:**
```
User Input → Form Component → AuthContext.updateProfile() → API Route → Supabase → UI Update
```

### **Dependencies:**
- **AuthContext** for profile state
- **Supabase** `user_profiles` table
- **Types** from `app/lib/auth/types.ts`

### **Impact Analysis:**
⚠️ **High Impact**: Profile API changes affect onboarding AND profile editing
⚠️ **Medium Impact**: Form component changes affect user experience
⚠️ **Low Impact**: UI styling changes are isolated

---

## 📊 **Dashboard System**

The daily entry point `/dashboard` now prioritizes an accepted-session summary
(`TodayPlan`) and logging shortcuts. Historical dashboard reports are at
`/progress`. `/capture` routes users to existing Program, workout, and meal
logging flows. No new persistence boundary is introduced. See ADR-0009 for the
mobile navigation and safe-area contract.

### **Core Components:**
```
Dashboard:
├─ Dashboard Page (`app/dashboard/page.tsx`)
├─ Dashboard Stats API (`app/api/dashboard-stats/route.ts`)
├─ Deterministic Aggregates (`app/lib/aggregates/dashboard.ts`)
├─ Versioned View Templates (`app/lib/view-templates.ts`)
├─ View Template API (`app/api/view-templates/[viewType]/route.ts`)
├─ Async Narrative Component (`app/components/DashboardNarrative.tsx`)
├─ Narrative API (`app/api/dashboard-narrative/route.ts`)
├─ Compute-vs-Compose Guard (`app/lib/dashboard-narrative.ts`)
├─ Narrative Orchestration (`app/lib/dashboard-narrative-service.ts`)
├─ User-Scoped Cache Adapter (`app/lib/dashboard-narrative-store.ts`)
└─ Error Boundary (`app/components/ErrorBoundary.tsx`)
```

### **Hybrid Render Invariant:**
```
Supabase domain tables/views → app-computed facts → deterministic cards (immediate)
                                  └─ versioned template + LLM seam → validated narrative (async)
                                                                       └─ view_compositions cache
```

The app remains authoritative for every number. The model can only compose a
bounded headline, summary, and section-tagged highlights; output containing a
number absent from the deterministic facts is rejected. The narrative cache is
private per user and keyed by local day, template version/content, and facts
content. A relevant new log changes the facts fingerprint and causes a cache
miss without write-path invalidation hooks. If the API, cache, or provider is
unavailable, the existing numeric dashboard remains usable.

### **Data Sources:**
- **Workouts** from `workouts` table
- **Block Scores** from `block_scores` table (optional)
- **User Profile** for personalization
- **Compact workout/recovery facts** from `get_programming_readiness_context`
- **Local-day nutrition facts** regrouped from user-scoped `meals` using the
  caller timezone offset, plus current `daily_targets`
- **Recent records** from `personal_records`
- **Ephemeral composition cache** from `view_compositions` (presentation only)

### **Dependencies:**
- **Authentication** (protected route)
- **Multiple Database Tables** (workouts, block_scores, user_profiles)
- **Provider-neutral LLM seam** (`app/lib/llm/client.ts`) for narrative composition
- **Error Handling** for graceful failures

### **Impact Analysis:**
⚠️ **Medium Impact**: Dashboard changes affect main user landing page
⚠️ **Low Impact**: Stats API changes are isolated to dashboard

---

## 🍽️ **Food Tracking System**

### **Core Components:**
```
Food Tracking:
├─ Food Progress Page (`app/food-progress/page.tsx`)
├─ Meal Components:
│  ├─ FastMealLogger (`app/components/FastMealLogger.tsx`)
│  ├─ MealCameraCapture (`app/components/MealCameraCapture.tsx`)
│  ├─ MealEntryCard (`app/components/MealEntryCard.tsx`)
│  ├─ MealEditModal (`app/components/MealEditModal.tsx`)
│  └─ MealDisplayExample (`app/components/MealDisplayExample.tsx`)
├─ Progress Views:
│  ├─ DailyProgressView (`app/components/DailyProgressView.tsx`)
│  └─ WeeklyAdherenceView (`app/components/WeeklyAdherenceView.tsx`)
└─ Integration (`app/components/FoodTrackingIntegration.tsx`)
```

### Dated body composition and calorie comparison

Web Nutrition Trends uses `BodyCompositionTrends` and the owner-authenticated `/api/body-composition` route. Dated manual weight and optional body-fat entries live in `body_composition_measurements`. The route and the owner-authenticated MCP tool `get_nutrition_trends` share the same 30/90-day projection. It reads canonical meal revisions, dated manual measurements and WHOOP cycle estimates. Unavailable dates stay separate from zero calories. The current configured target is insufficient to establish historical applicability. Profile remains the owner of its undated measurements and unit preference. [ADR-0060](../decisions/ADR-0060-dated-body-composition.md)

The ChatGPT Nutrition review card uses the existing owner OAuth connection and writes to the same measurement and target tables. The review creates no database rows. Confirmation uses a signed proposal tied to the owner, current revision, and exact change. The web and plugin share the measurement writer. The database advances revisions on web and plugin edits.

### **API Routes:**
```
Meal Management:
├─ /api/meals/common - Deterministic common/recent meal projection
├─ /api/meals/quick-log - Idempotent snapshot copy with a fresh timestamp
├─ /api/meals/upload - Photo upload & AI analysis
├─ /api/meals/analyze - AI nutrition analysis
├─ /api/meals/daily - Daily meal summaries
├─ /api/meals/[id] - Individual meal CRUD
└─ /api/meals/cleanup - Photo cleanup

Reviewed Food Facts:
└─ /api/foods/log - Manual-label catalog upsert and deterministic meal log
```

### **Supporting Systems:**
```
Target Management:
├─ TargetManagement (`app/components/TargetManagement.tsx`)
├─ /api/targets - Nutrition targets CRUD
└─ target-management.ts (`app/lib/target-management.ts`)

Adherence Tracking:
├─ /api/adherence/weekly - Weekly adherence calculation
└─ adherence-calculator.ts (`app/lib/adherence-calculator.ts`)
```

### **Native Automatic Meal Photos (local compile harness; not deployed):**
```
Apple Camera
  └─ PhotoKit background-upload extension (`ios/BackgroundUpload`)
       ├─ full read-write authorization + enable/disable host UI (`ios/App`)
       ├─ deterministic pending/processed ledger (`ios/Shared`)
       ├─ future on-device food gate (not implemented)
       └─ future private review-first ingestion endpoint (not implemented)
```

ADR-0005 owns this boundary. The current native target contains a fail-closed
physical-device protocol probe. Its committed upload URL is
`https://example.invalid`, so it cannot upload in repository configuration.
With a separately approved private HTTPS endpoint, it baselines persistent
changes, selects at most the newest inserted image, and registers one PhotoKit
upload job. The disposable endpoint contract answers `OPTIONS` with `501`,
discards the POST body, and never creates a meal. A credential-free GitHub macOS
workflow generates the project from `ios/project.yml`, runs the pure ledger and
signing-contract tests, and compiles the app and extension without signing. A
separate manual-only workflow can sign and upload one internal TestFlight build
after approval in the protected `TestFlight` environment. Apple portal records,
signing material, the upload endpoint, workflow dispatch, device credentials,
server ingestion, and automatic meal creation remain outside the active runtime.
The canary does not use an App Group unless Apple proves one is required.

### **Utility Libraries:**
- **Storage** (`app/lib/storage.ts`) - File management
- **Meal Storage** (`app/lib/meal-storage.ts`) - Meal data persistence
- **Macro Validation** (`app/lib/macro-validation.ts`) - Nutrition validation
- **Meal Photo Analysis** (`app/lib/nutrition/meal-photo-analysis.ts`) -
  provider-neutral vision prompt plus one bounded parser that validates every
  item, total, and confidence value and recomputes canonical totals before the
  upload or analyze route can persist nutrition data
- **Offline Queue** (`app/lib/offline-queue.ts`) - Offline support

### **Dependencies:**
- **Provider-neutral LLM seam** (`app/lib/llm`) for per-task Anthropic/OpenAI analysis
- Meal images are analyzed in-request and discarded; `photo_url` remains null
- Common meals are derived from exact non-review-pending `meals` snapshots; no
  LLM or mutable common-meal template is involved
- Manual nutrition-label facts are review-gated and stored in private
  `food_catalog_entries`; logged meal items retain immutable macro snapshots
- **Database Tables**: `meals`, `food_catalog_entries`, `daily_targets`, `daily_summaries`
- **Types**: `app/lib/types/food-tracking.ts`

### **Impact Analysis:**
⚠️ **High Impact**: Changes to meal storage affect ALL food tracking features
⚠️ **High Impact**: API route changes affect mobile app functionality
⚠️ **Medium Impact**: Component changes affect specific UI areas
⚠️ **Low Impact**: Individual meal component changes are isolated

---

## 🏋️ **Workout Tracking System**

### **Core Components:**
```
Workout System:
├─ Log Workout Page (`app/log/page.tsx`)
├─ Coach Conversation (`app/coach/page.tsx`, shared V2 client)
├─ Legacy Query Redirect (`app/query/page.tsx` → `/coach`)
├─ Workout APIs:
│  ├─ Parse Workout (`app/api/parse-workout/route.ts`)
│  ├─ OCR Workout (`app/api/ocr-workout/route.ts`)
│  ├─ Workouts Data (`app/api/workouts/route.ts`)
│  ├─ Transcribe Audio (`app/api/transcribe-audio/route.ts`)
│  └─ Query Interface (`app/api/query/route.ts`)
└─ Fitness Insights (`app/api/fitness-insights/route.ts`)
```

### **Input Methods:**
```
Multi-Modal Workout Logging:
├─ Manual Text Entry (traditional typing)
├─ Photo Capture & OCR (whiteboard extraction)
├─ Voice Recording (Web Speech API)
└─ Google Sheets Integration (external data source)
```

### **Data Flow:**
```
Workout Input → Processing → Storage → Query/Analysis
├─ Photo → OCR API → Text Extraction → Parse Workout
├─ Voice → Web Speech API → Text → Parse Workout  
├─ Manual → Direct Text → Parse Workout
└─ Google Sheets → CSV Import → Workout Data
```

Audited workout capture maintains Personal Records in `personal_records` from
completed sets of exactly 1, 3, or 5 reps. The web and ChatGPT read this
projection. Named workout benchmarks use `benchmark_prs`. See
[ADR-0057](../decisions/ADR-0057-personal-record-rep-maxes.md).

### **Dependencies:**
- **AI Services**: provider-neutral `complete()` seam for OCR text extraction
- **Browser APIs**: Web Speech API for voice input
- **External Data**: Google Sheets for workout templates
- **Database Tables**: `workouts`, `movements`, `benchmark_prs`
- **Cross-Domain Types** (`app/lib/types/cross-domain.ts`)
- **Image Processing**: `app/lib/imageUtils.ts` for photo compression

### **Impact Analysis:**
⚠️ **High Impact**: OCR API changes affect photo-based workout logging
⚠️ **Medium Impact**: Workout parsing changes affect all input methods
⚠️ **Medium Impact**: Query system changes affect workout analysis features
⚠️ **Low Impact**: Individual input method changes are mostly isolated

---

## 🎨 **UI & Layout System**

### **Core Layout:**
```
App Structure:
├─ Root Layout (`app/layout.tsx`)
│  ├─ Navigation (mobile-first)
│  ├─ AuthProvider wrapper
│  ├─ ToastProvider wrapper
│  └─ ErrorBoundary wrapper
├─ Global Styles (`app/globals.css`)
└─ Shared Components:
   ├─ Toast (`app/components/Toast.tsx`)
   ├─ Breadcrumbs (`app/components/Breadcrumbs.tsx`)
   ├─ UserMenu (`app/components/UserMenu.tsx`)
   └─ OfflineQueueStatus (`app/components/OfflineQueueStatus.tsx`)
```

### **Design System:**
- **Mobile-First** responsive design
- **Dark Mode** support via Tailwind
- **Touch Targets** minimum 44px (mobile accessibility)
- **Error Boundaries** for graceful failure handling

### **Impact Analysis:**
⚠️ **High Impact**: Layout changes affect ALL pages
⚠️ **High Impact**: Global CSS changes affect entire app styling
⚠️ **Medium Impact**: Shared component changes affect multiple pages
⚠️ **Low Impact**: Individual component styling is isolated

---

## 🔧 **Utility & Infrastructure**

### **Session Management:**
- **Session Management** (`app/lib/session-management.ts`) - User session handling
- **Error Handling** (`app/lib/error-handling.ts`) - Centralized error management

### **API Infrastructure:**
- **Health Check** (`app/api/health/route.ts`) - System health monitoring
- **Supabase Clients** - Database connection management

### **Impact Analysis:**
⚠️ **High Impact**: Session management changes affect ALL authenticated features
⚠️ **Medium Impact**: Error handling changes affect user experience
⚠️ **Low Impact**: Health check changes are isolated

---

## 🗄️ **Database Schema Dependencies**

### **Core Tables:**
```
Database Relationships:
├─ user_profiles (1:1 with auth.users)
│  └─ Referenced by: meals, workouts, daily_targets
├─ meals (many:1 with user_profiles)
├─ food_catalog_entries (many:1 with auth.users; private reviewed label facts)
├─ workouts (many:1 with user_profiles)
├─ daily_targets (1:1 with user_profiles)
├─ movements (reference data)
└─ benchmark_prs (many:1 with user_profiles)
```

### **Migration Files:**
- `complete-holistic-migration.sql` - Full schema setup
- `cross-domain-integration-migration.sql` - Cross-feature integration
- `food-tracking-migration.sql` - Food tracking tables
- `fix-food-tracking-rls-policies.sql` - Security policies

### **Impact Analysis:**
⚠️ **Critical Impact**: Schema changes require careful migration planning
⚠️ **High Impact**: RLS policy changes affect data security
⚠️ **Medium Impact**: New tables require API route updates

---

## 🔄 **Data Flow Patterns**

### **Authentication Flow:**
```
User → Auth Form → API Route → Supabase Auth → AuthContext → Protected Routes
```

### **Profile Update Flow:**
```
User → Form Component → AuthContext.updateProfile() → API Route → Supabase → State Update
```

### **Food Tracking Flow:**
```
User → Camera → Upload API → Strict Shared Photo Analysis → Meal Storage → Progress Views
```

### **Workout Tracking Flow:**
```
Multi-Modal Input → AI Processing → Structured Data → Storage → Query/Analysis

Photo Input:
User → Camera Capture → Image Compression → OCR API → Text Extraction → Parse Workout

Voice Input:
User → Web Speech API → Real-time Transcription → Text Processing → Parse Workout

Manual Input:
User → Text Entry → Direct Processing → Parse Workout

Query Flow:
User Question → Query API → Database Search → AI Analysis → Natural Language Response
```

---

## ⚠️ **Critical Dependencies & Risk Areas**

### **High-Risk Changes:**
1. **AuthContext modifications** - Affects entire app
2. **Supabase client changes** - Affects all data operations
3. **Database schema changes** - Requires migration planning
4. **API route authentication** - Security implications
5. **Layout component changes** - Affects all pages
6. **OCR/AI processing changes** - Affects workout photo logging
7. **Image compression utilities** - Affects photo upload performance

### **Medium-Risk Changes:**
1. **Individual API routes** - Affects specific features
2. **Form components** - Affects user workflows
3. **Shared utility functions** - Multiple feature impact
4. **Error handling patterns** - User experience impact

### **Low-Risk Changes:**
1. **Individual page styling** - Isolated impact
2. **Static content updates** - No functional impact
3. **Individual component logic** - Feature-specific impact
4. **Documentation updates** - No code impact

---

## 🧪 **Testing Strategy by Component**

### **Critical Path Testing:**
1. **Authentication Flow** - Sign up → Onboarding → Dashboard
2. **Profile Management** - Weight input, profile editing
3. **Food Tracking** - Photo upload → AI analysis → Progress tracking
4. **Mobile Responsiveness** - Touch targets, navigation

### **Integration Testing:**
1. **Auth + Profile** - Onboarding completion
2. **Profile + Food Tracking** - Target setting + meal logging
3. **Dashboard + All Systems** - Data aggregation display

---

## 📋 **Change Impact Checklist**

Before making changes, consider:

### **Authentication Changes:**
- [ ] Will this affect user login/logout?
- [ ] Do protected routes need updates?
- [ ] Are there database schema implications?
- [ ] Will existing users be affected?

### **API Changes:**
- [ ] Are there breaking changes to request/response format?
- [ ] Do frontend components need updates?
- [ ] Are there authentication/authorization implications?
- [ ] Will this affect mobile app functionality?

### **Component Changes:**
- [ ] Which pages use this component?
- [ ] Are there shared dependencies?
- [ ] Will this affect mobile responsiveness?
- [ ] Are there accessibility implications?

### **Database Changes:**
- [ ] Is a migration script needed?
- [ ] Will this affect existing data?
- [ ] Are RLS policies impacted?
- [ ] Do API routes need updates?

---

## 🔍 **Debugging Guide by System**

### **Authentication Issues:**
1. Check AuthContext state
2. Verify Supabase connection
3. Check API route responses
4. Validate database user_profiles

### **Profile Issues:**
1. Check form validation
2. Verify API route functionality
3. Check database updates
4. Validate AuthContext updates

### **Food Tracking Issues:**
1. Check photo upload process
2. Verify AI API responses
3. Check meal storage
4. Validate progress calculations

### **Dashboard Issues:**
1. Check API data aggregation
2. Verify database queries
3. Check error handling
4. Validate user permissions

---

*Last Updated: January 6, 2026*
*Next Review: After major feature additions*

---

## 🧪 **Testing Infrastructure**

### **Test Suite Organization:**
```
Testing Framework:
├─ Vitest Configuration (`vitest.config.ts`)
├─ Test Setup (`test/setup.ts`)
└─ Test Categories:
   ├─ Unit Tests (individual functions)
   ├─ Integration Tests (API + database)
   ├─ Performance Tests (load + response time)
   └─ Real Implementation Tests (end-to-end workflows)
```

### **Test Coverage Areas:**
```
Food Tracking Tests:
├─ adherence-scoring.test.ts - Nutrition adherence calculations
├─ ai-analysis.test.ts - AI meal analysis accuracy
├─ macro-calculation.test.ts - Nutrition macro calculations
├─ photo-lifecycle.test.ts - Photo upload and processing
├─ target-validation.test.ts - Nutrition target validation
└─ weekly-aggregation.test.ts - Weekly progress aggregation

System Tests:
├─ data-validation.test.ts - Data integrity validation
├─ integration-performance.test.ts - API performance testing
├─ manual-override.test.ts - Manual data override scenarios
├─ performance.test.ts - System performance benchmarks
└─ real-implementation.test.ts - End-to-end user workflows
```

### **Testing Dependencies:**
- **Vitest** for test runner and assertions
- **Test Database** for isolated testing
- **Mock APIs** for external service testing
- **Performance Benchmarks** for regression detection

### **Impact Analysis:**
⚠️ **High Impact**: Test infrastructure changes affect development workflow
⚠️ **Medium Impact**: New test categories require setup updates
⚠️ **Low Impact**: Individual test additions are isolated

---

## Adaptive Coach System

### Core modules

```
Adaptive Coach:
|- Machine-readable doctrine (`app/lib/coach/reference.ts`)
|- Complete-programming evidence and composition contract (`app/lib/coach/programming-reference.ts`)
|- Shared qualitative isometric guidance and explicit reviewed hold editing (`app/lib/coach/isometric-guidance.ts`)
|- Generic adaptive goal, quality, assessment, protocol, observation, evidence,
|  hypothesis, unit, and comparability contracts
|  (`app/lib/coach/adaptive-programming-contracts.ts`)
|- Immutable goal, quality-emphasis, hypothesis, assessment, and evaluation trace
|  (`app/lib/coach/adaptive-plan.ts`)
|- Legacy deterministic policy and planner v0.2 (`app/lib/coach/policy.ts`, `planner.ts`)
|- Structured v0.3 intake and profile construction (`app/lib/coach/complete-intake.ts`)
|- v0.3 profile, coverage, and prescription contracts (`app/lib/coach/programming-schema.ts`)
|- v0.3 dose, progression, review, and time policy (`app/lib/coach/programming-policy.ts`)
|- Versioned movement definitions and substitution graph (`app/lib/coach/movement-catalog.ts`)
|- Goal-to-week coverage ledger and day assignment (`app/lib/coach/weekly-coverage.ts`)
|- Role-based complete session composition (`app/lib/coach/session-composer.ts`)
|- Legacy eight-week and rolling one-week draft assembly (`app/lib/coach/complete-program.ts`)
|- Whole-plan completeness gate (`app/lib/coach/program-validator.ts`)
|- Bounded athlete context (`app/lib/coach/athlete-context.ts`)
|- Deterministic session feedback and weekly review (`app/lib/coach/execution-feedback.ts`)
|- Socius prompt and tools (`app/lib/agents/`)
|- Persistent setup, proposal, and active-plan view (`app/program/`)
|- Authenticated coach workflow routes (`app/api/coach/`)
|- Canonical user state (Supabase coach tables)
`- Atomic memory, proposal, plan, and session-result transitions (database RPCs)
```

### Authority and data flow

```
Athlete statements + logged facts
  -> Program setup and explicit assessment or memory confirmation
  -> user-scoped Supabase state
  -> deterministic planning policy
  -> atomic immutable proposed weekly plan version + sessions
  -> persistent athlete preview
  -> athlete acceptance RPC
  -> active prescribed sessions
  -> check-ins and logged results
  -> next inspectable adaptation proposal
```

Supabase is canonical for adaptive programming. New rolling programs persist a
durable goal, quality emphasis, and hypothesis but only one Monday-through-Sunday
prescription at a time. Future weeks are not generated or hidden. Google Sheets
is not imported or synchronized into this system. Global doctrine and numeric policy remain
version-controlled application assets; stored plans retain their doctrine and
policy versions. The LLM selects context, asks questions, and composes concise
coaching language. Application policy computes numeric prescriptions, and only
an explicit atomic acceptance transition can activate a plan.

Execution feedback follows the same authority boundary. Completing or skipping
a prescribed session and storing its concise RPE, energy, pain, outcome, and
note check-in is one idempotent database transition. The app computes the
current-week review directly from accepted session statuses and canonical
check-ins; opening Program does not invoke an LLM. A review may preview
continuation, a lower-stress replacement, or a safety pause, but it never edits
future prescriptions. Any multi-session adjustment still requires a separately
generated and explicitly accepted replacement plan.

`/program` is the durable review surface; `/coach` is the canonical
conversational surface for questions and explanation. `/v2` remains a
compatibility alias to the same client component, and `/query` redirects to
`/coach`; none of these entry points creates a second chat-state owner. The
versioned planning kernel emits
domain-specific session roles, timed blocks, equipment-supported movement
choices, working ranges, effort, rest, stop, substitutions, and progression.
Saved strength assessments add labeled percentage and rounded load ranges only
when the prescribed movement matches the assessment. The model does not invent
these values.

ADR-0007 separates the durable direction, accepted weekly dose, and session
autoregulation clocks. A deterministic `coach_weekly_reviews` record owns
every weekly conclusion, including continuation and insufficient-evidence
outcomes. A review uses the current week for execution tolerance and
protocol-defined rolling windows for repeated performance evidence. Every next
week requires explicit acceptance. Existing accepted eight-week plans keep their
stored policy and payload until the athlete accepts a rolling replacement.
The authenticated `/api/coach/weekly` surface reads state and creates the first
weekly proposal. `/review` records the immutable current-week conclusion and may
create the adjacent proposal. `/reviews/[id]/proposal` reconstructs a lost
proposal response only when that review belongs to the currently accepted plan.
`/convert` creates an inactive rolling replacement for a legacy plan. None of
these routes activates a plan; the existing explicit proposal-acceptance route
remains the only activation boundary.

The broader doctrine describes what each adaptation requires. The separate
complete-programming reference records the evidence and product contract for
assembling weeks and sessions: completeness is defined by adaptation roles,
weekly coverage, and the athlete's time and recovery budget rather than a fixed
exercise count. The v0.3 schema normalizes one lead goal and at most
two secondary goals, per-day time budgets, traceable weekly requirements, and
role-based prescription details. The v0.3 policy owns numeric starting
bounds and review behavior. The movement catalog owns equipment, skill, cost,
constraint, coverage, assessment-alias, substitution, and progression tags;
substitutions must preserve the requested domain and coverage target. These
definitions feed the weekly coverage scheduler, which creates requirements
before movements are chosen, accounts for dose and estimated time, separates
incompatible exposures when possible, and emits explicit time, recovery,
equipment, constraint, experience, or unsupported gaps. The session composer
turns assigned coverage into task-specific preparation,
priority, secondary, assistance/capacity, and conditioning blocks with
inspectable selection reasons, policy dose, recovery, stop conditions, and
equivalent substitutions. The legacy eight-week draft assembler preserves the
same profile snapshot across eight independently inspectable weekly ledgers and
leaves weeks 4 and 8 pending athlete review rather than fabricating a uniform
deload. The rolling assembler builds only the next weekly ledger from the accepted
direction, prior dose, and immutable weekly review. The completeness gate rejects unaccounted coverage, invalid sequencing,
time or dose drift, ineligible movements, false substitutions, vague interval
work, unproven loads, and missing review state. The proposal route builds a
structured v0.3 profile, runs this gate, and only then invokes the
existing atomic proposal RPC. The storage compatibility migration broadens the
immutable prescription check to accept both legacy v0.2 and complete v0.3
formats without changing RLS, grants, triggers, or RPC authority. The active
Program view renders by stored format, so already accepted legacy sessions
remain readable and are never silently upgraded or recomputed. The database
migration must precede the matching application deployment.

An active program does not block future programming. The athlete may create an
immutable replacement proposal against the current accepted version while that
version remains active. A separate stale-base-checked acceptance transition
supersedes it and updates program metadata atomically.

### Approved layered evidence extension

ADR-0006 defines the evidence and memory boundary for the adaptive coach. The
versioned generic goal, quality, assessment, protocol, observation, evidence,
hypothesis, unit, and comparability contracts live in
`app/lib/coach/adaptive-programming-contracts.ts`. The existing
`coach_memories`, `coach_strength_assessments`, `workouts`,
`prescribed_sessions`, `coach_checkins`, plan-version, proposal, and WHOOP
records remain canonical. The additive
`docs/migrations/layered-adaptive-evidence-migration.sql` migration introduces
versioned `measurement_imports`, append-only `performance_observation_groups`
and `performance_observation_values`, owner-safe
`performance_observation_links`, and effective/review timestamps on confirmed
memory. Authenticated clients have owner-scoped read access only. The complete
plan builder now attaches a versioned adaptive trace from each goal through its
quality emphasis, hypothesis, assessment schedule, repeated expected signals,
evaluation policy, and composed coverage requirements. Assessment catalog
version 0.2.0 defines session RPE as a typed training signal with the
`session-rpe-ten-point` protocol; it is evidence input, not a standalone plan
decision.

Completion contract v2 closes the canonical-workout gap. The authenticated
session-completion route validates performed work and typed observations, then
the `record_coach_session_result_v2` transaction creates or replays one workout,
one check-in, one automatic session-RPE observation, any supplied observations,
and the prescribed-session link. It commits the session terminal state last.
Skipped sessions create no workout or performance evidence. Legacy completion
remains readable and callable without fabricating historical workout links.

The proposal route stores the trace in the immutable plan intent. Legacy v0.2
and v0.3 session prescriptions remain unchanged. Completion contract v2 and
the context selector implement the bounded write and purpose-specific read
transitions. The deterministic adaptation evaluator adds evidence snapshots
and review-gated replacement drafts.

The Program page projects each accepted adaptive assessment schedule onto one
compatible prescribed session without mutating the plan. Its mobile-first
Today card collects advisory readiness, only the scheduled measurement, and a
minimal terminal result. The client builds and validates completion contract v2
before calling the atomic route. An interrupted save freezes the full request
and idempotency key for exact replay; editing explicitly abandons that pending
key. The server response replaces the client context and exposes the terminal
canonical-workout link. The Qwik adapter adds the first reviewed external
measurement-import path. The trust center makes confirmed memory, import review,
quality progress, and adaptation explanations athlete-visible and correctable.

`app/lib/coach/qwik-import.ts` supports only the fixture-backed
`qwik-vbt-json-1.10` format. The browser reads, hashes, parses, and previews the
file locally. `app/program/qwik-import-panel.tsx` owns the athlete-facing file
picker and normalized preview inside the Program trust center. It sends only
the sanitized normalized submission to the authenticated import route, which
rejects raw-text and bar-path keys and uses `record_qwik_import_v1` to store an
idempotent manifest plus normalized load, repetition, and per-repetition mean
concentric velocity observations. Interrupted saves retain the exact request
body and idempotency key. Every row starts pending review and unverified.
Ambiguous or unmapped movements remain incomplete and non-comparable. Raw JSON,
full vendor payloads, and bar-path arrays are never included in the supported
upload flow; the Qwik raw-artifact policy is `user_retained_not_uploaded`. The
original file remains with the athlete.
The canonical barbell-bench definition is `evidence_only`: Qwik can map
comparable bench observations to it, but adding the alias does not alter the
versioned deterministic programming catalog or existing generated plans.

`app/lib/coach/trust-center.ts` builds the bounded four-part trust read model.
`app/api/coach/trust/route.ts` authenticates before parsing writes, rejects raw
measurement keys recursively, and routes authority-changing actions through
idempotent database transitions. `app/program/coach-trust-center.tsx` preserves
the exact request and idempotency key after an interrupted save. The
`coach_memory_review_events`, `measurement_import_review_events`, and
`adaptation_proposal_review_events` tables retain append-only athlete decisions.
Memory correction creates a new confirmed version. Withdrawal and rejection
retain reason-bearing history. An explicit ambiguous Qwik selection may create
one athlete-confirmed comparable replacement group; the original pending group
is superseded and its old values are excluded. The UI keeps targets, estimates,
proxies, training signals, and direct outcomes visually distinct.

Adaptation proposal rationale now stores the evaluator's bounded explanation,
confidence, included observation count, and exclusion reasons. A proposal is a
draft. The existing acceptance RPC remains the only plan activation boundary,
and response-loss retry can replay an already accepted proposal safely.

Neither the contracts, storage tables, nor evaluation criteria can activate
plans. The approved layers are:

| Data owner | Write authority | Lifecycle and retention | Required provenance |
| --- | --- | --- | --- |
| Version-controlled doctrine and protocol policy | Reviewed application change | Retain every version referenced by stored data; supersede instead of rewriting | Policy, protocol, schema, and algorithm version or content hash |
| Confirmed athlete facts and typed assessments in Supabase | Explicit authenticated athlete confirmation, including confirmation of an imported candidate | Create a new version for corrections; exclude superseded, withdrawn, or expired values from active use; retain history while the account and referencing decisions remain | Source, effective time, confirmation, status, fingerprint, and supersession link |
| Canonical `workouts`, prescribed-session link, `coach_checkins`, and existing WHOOP tables | Authenticated logging, one atomic completion flow, or a reviewed integration | Retain for the account lifetime unless the athlete deletes it; make corrections explicit and invalidate dependent evidence; never create a competing workout or WHOOP store | Stable IDs, observed and captured time, input source, schema version, and idempotency key |
| Append-only normalized performance observations and private source-import manifests | Validated logger or athlete-confirmed idempotent importer | Supersede or exclude instead of overwriting; retain normalized rows and manifests with the account; require a declared raw-artifact retention class and duration before production activation | Source record ID, content hash, unit, protocol and version, variation, comparability tags, status, and artifact retention class |
| Deterministic derived evidence and disposable read models | Versioned application evaluator only | Retain evidence referenced by a decision; regenerate or evict unreferenced projections; invalidate on source correction | Observation IDs, window, sample count, exclusions, evaluator version, freshness, confidence, and content hash |
| Immutable programming hypotheses, adaptation proposals, and plan versions | Deterministic policy proposes; explicit athlete acceptance RPC activates | Append-only for the account lifetime; replace rather than edit | Evidence IDs, policy version, rationale, decision time, and accepted plan version |

Promotion is one-way and gated. Conversation or model inference can create a
review candidate only. Stable facts require explicit confirmation. Measurements
require explicit logging or athlete-confirmed import. Evidence requires compatible active
observations and a deterministic evaluator. One session or readiness score cannot
change block emphasis. Insufficient, stale, or incompatible evidence holds the
plan and requests only the smallest measurement that can change the decision.
Only explicit acceptance can activate a replacement plan.

Coach retrieval is purpose-specific. Planning, session execution, adaptation
review, and explanation each assemble a bounded structured packet with source,
freshness, protocol, confidence, exclusions, and missingness. Arbitrary recent
memory and vector similarity are not numeric authority.
`app/lib/coach/evidence-context.ts` defines six deterministic read models:
today session, weekly review, adaptation review, new planning, metric history,
and general coaching. Each packet carries an as-of time, active-plan scope,
selected memory and observation IDs, sample counts, source verification,
protocol and comparability identity, algorithm version, hard limits, and
explicit missingness. Expired or overdue memory, future-captured data,
unverified observations, superseded imports, stale-plan sessions, and
cross-user rows are excluded. Truncated or failed reads are never labeled
complete.

`app/lib/coach/adaptation-evaluator.ts` converts an adaptation-review packet
into a versioned continue, progress, maintain, redirect, recover, hold, or pause
decision. It canonicalizes units, counts distinct exposures instead of sets,
keeps direct outcomes separate from proxies, estimates provisional variability,
and requires repeated directional agreement. Its content-addressed snapshot
records included and excluded observation IDs, protocol signatures, windows,
sample and exposure counts, safety sources, confidence, and algorithm versions.
The adaptation-review API may store that snapshot in a new immutable replacement
draft, but the accepted plan remains unchanged until explicit acceptance.
Raw vendor payloads, bar-path arrays, images, and video stay outside
hot relational queries and model context; a private raw artifact is allowed
only under a source-specific retention policy. Import manifests retain hashes
and status after raw content expires. A source may instead declare that raw
content is not uploaded. Qwik uses that policy and retains only normalized
metrics, bounded provenance, and the source SHA-256 in Supabase.

Corrections never rewrite history. A fact or observation is superseded or
excluded, dependent evidence is invalidated, and a new evaluation or proposal is
created. A plan rollback is a newly accepted replacement version. Code rollback
does not reinterpret stored records under a different policy version. Import
retries must match their source fingerprint or fail closed. All user-owned tables
and private objects remain tenant-scoped; new tables require RLS, `FORCE ROW LEVEL
SECURITY`, composite ownership constraints, least-privilege grants, and bounded
idempotent transitions.

APEX remains a proving example rather than a scoring ontology. APEX scoring
tables, vendor-controlled programming decisions, chat history as source of
truth, automatic memory promotion, duplicated WHOOP data, default video
retention, medical diagnosis, and silent plan activation are non-goals.

### Critical invariants

- Existing eight-week plans retain their recorded week 4 and week 8 review-led
  behavior. New rolling programs have no fixed deload week; recovery changes are
  evidence-led.
- New rolling programs store and expose only one accepted Monday-Sunday dose.
- Every completed weekly review is immutable and reproducible, including a
  decision to continue or collect more evidence.
- Goal horizons, rolling evidence windows, and weekly prescription windows are
  separate contracts.
- Durable memory is explicit, versioned, correctable, provenance-bearing, and
  idempotent; inferred conversation is not silently persisted.
- Accepted plan and prescription content is immutable.
- Stored legacy and v0.3 prescriptions render from their accepted payload; the
  app does not recompute either format under a newer policy.
- RLS and composite ownership constraints keep all athlete state user-scoped.
- Stale proposals fail rather than overwriting a newer accepted plan.
- Proposal creation never mutates the currently accepted plan.
- A terminal prescribed-session result and its check-in are recorded atomically.
- Weekly reviews are deterministic and do not spend LLM tokens.
- Adaptation previews never invent numeric changes or mutate future sessions.
- Structured facts, observations, evidence, and decisions never collapse into
  one flexible memory or transcript store.
- Performance evidence never changes block emphasis from one noisy session or
  one readiness value.

See `docs/decisions/ADR-0003-adaptive-coach-state-and-authority.md`.
See `docs/decisions/ADR-0006-layered-adaptive-programming-evidence-and-memory.md`.
The current deterministic numeric and selection ranges are recorded in
`docs/coach/programming-policy-0.2.0.md`.
The researched construction contract and v0.3 implementation boundary are
recorded in `docs/coach/complete-programming-evidence-research.md` and
`docs/coach/programming-kernel-v0.3-spec.md`.


## Logging and accepted-plan boundary (2026-09-04)

ADR-0008 extends shared logging to the agent, text parsing, and meal-photo routes.
`app/lib/client/logging-request.ts` freezes request identity/input/time for retry.
`app/lib/logging/server.ts` claims and finalizes authenticated database receipts;
`save_logged_activity` owns canonical workout/block or meal inserts. Uncertain
writes stop processing and remain reconcilable through their saved entity IDs.
Session RPE uses the existing NUMERIC column without rounding. The narrowly scoped
`confirm_failed_workout_request` RPC proves an exact terminal legacy failure has
no saved entities or capture operations before permitting a fresh submission.
Historic receipts remain unchanged and their keys stay closed. See
[ADR-0029](../decisions/ADR-0029-fractional-workout-effort-and-failed-save-recovery.md).
Photo response persistence shares the meal transaction. No worker automatically
re-executes a claimed request. See the release notes for precise scope/limitations.

`app/lib/coach/todays-program.ts` projects the accepted runtime plan into Coach's
summary and trainer context. Trainer receives the stored prescription; neither
consumer substitutes hardcoded Google Sheets programming. Program remains the
execution and explicit plan-acceptance surface.

The `verify` CI job includes executable PGlite migration/transaction tests and
mobile Chromium retry journeys with simulated external services. Production
canaries remain a release step. See `docs/releases/app-quality-2026-09-04.md`.

## Low-touch entry and feature retirement (September 2026)

See [ADR-0010](../decisions/ADR-0010-low-touch-entry-and-feature-retirement.md). Coach now uses shared navigation. Onboarding completion uses the shared age-and-goal predicate in app/lib/auth/onboarding.ts. Template reuse is account-scoped local draft preference data. Leaderboard pages and APIs are retired without database deletion. PR baselines remain stored but are excluded from celebration and default record counts.

### Exercise preferences (ADR-0014)

The optional favorites editor saves a bounded `exercise_preferences` snapshot in
existing coach memory. `exercise-preferences.ts` owns validation and curated
interest mappings; `exercise-preferences-context.ts` applies confirmed preferences
to newly composed drafts. Evidence selection reads the latest snapshot including
inactive versions to prevent stale positive preferences returning after withdrawal.
Avoidance participates in movement eligibility, including substitutions.
`COACH_EXERCISE_PREFERENCES_ENABLED` gates collection and fresh interpretation.
Apply `20260915220000_exercise_preferences.sql` before enabling the flag. Existing
accepted plans and ordinary weekly continuation keep their anchors.

### Selected evidence for coaching reasoning (ADR-0022)

`app/lib/coach/evidence-context.ts` selects canonical owned evidence.
`app/lib/coach/evidence-reasoning-context.ts` projects complete selected records
and measured samples under an explicit record budget. Socius consumes this view
when programming context is included, preserving source/protocol boundaries and
reporting every projection omission. The read-only `get_coach_evidence` tool adds
five validated retrieval purposes with trusted ownership/time and existing window
limits; accepted sessions remain available through `get_coach_state`.
`performed-work-context.ts` shares planning's bounded canonical history reader and
preserves factual quantities, effort and provenance behind the existing history
capability. Neither projection chooses numerical prescriptions or activates a
policy. See [ADR-0022](../decisions/ADR-0022-evidence-conditioned-coaching-proposals.md)
for staged authority and remaining integration boundaries.

`coaching-decision-context.ts` provides the shared validated read model of the
existing persisted weekly review and linked proposal. Its server helper scopes
reads to one athlete, program and accepted base, then checks included-source
invalidations and supersession. Coach runtime/chat and weekly GET use the same
projection; Program controls bind to the projected review/proposal identity.
This is saved-decision readback, not fresh reconciliation of all athlete context.
`profileForDirectionHorizon` rejects a supplied target that conflicts with a dated
confirmed active event, after refreshed intent is applied for new directions.

Rolling proposal creation captures `get_coach_context_revision()` before source
reads. Reviews persist it in `rationale.contextRevision`; draft plans persist it
in `input_snapshot.contextRevision`. The database owns the counter and compares
it transactionally when saving reviews/proposals and first accepting proposals.
Saved-review proposals retain the review's revision. This prevents source changes
from silently reusing a draft without changing accepted prescription snapshots.
See [ADR-0023](../decisions/ADR-0023-coach-proposal-context-revisions.md).

Fresh weekly reviews use `direction-reconciliation-server.ts` and the pure
`direction-reconciliation.ts` to compare latest owned intent/setup with the
accepted week. Supported changes use an explicitly confirmed replacement;
unsupported or unresolved input blocks generation with persisted reasons.
Accepted performance is still evaluated against the accepted profile. Saving
setup requires a fresh review, and live proposal controls bind to its exact ID.
See [ADR-0024](../decisions/ADR-0024-explicit-training-direction-reconciliation.md).

Shared coaching decision context also reads an optional `acceptedOrigin` through
the owned accepted proposal that created the active plan. Its prior-base review
remains historical, with explicit source correction status, separate from the
current review and all action controls. Chat and Program use the same origin.
See [ADR-0025](../decisions/ADR-0025-accepted-week-decision-origin.md).

Evidence selector `coach-context-selection-0.4.0` retains value provenance and a
bounded ledger of queried-owned exclusions; malformed meaningful record data is
omitted explicitly. `confirmed-outcome-scope.ts` resolves accepted outcome IDs
with exact measurement/binding matches and original semantic roles. Direct
adaptation eligibility remains a separate evaluator gate. The read-only
`get_coach_performed_work` tool deliberately widens the canonical history window
to at most 180 days; passive/planning defaults remain 28 days and session effort
remains separate from set effort. See
[ADR-0026](../decisions/ADR-0026-bounded-evidence-retrieval-fidelity.md).

Weekly review `weekly-review-0.4.0` preserves the accepted prescription when the
evaluator detects improvement; a possible numerical increment is not itself a
reason to change work. `signal-evidence-context.ts` projects explicit sensor
counts, selected values and associated performed work as factual review context.
The review endpoint stores it in existing rationale JSON under the same context
revision fence. `signal-evidence-readback.ts` validates the optional persisted
context for shared decision readback. It does not supply a physiological
reconciliation policy or promote working sets into direct assessments. See
[ADR-0027](../decisions/ADR-0027-signal-facts-before-prescription-changes.md).
