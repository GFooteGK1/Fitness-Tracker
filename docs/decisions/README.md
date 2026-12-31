# Architecture decisions

- [ADR-0067 — Coordinate WHOOP renewal](ADR-0067-whoop-renewal.md) — one renewal path across scheduled and interactive requests.

- [ADR-0066 — Matched WHOOP periods in Nutrition Trends](ADR-0066-matched-trends.md) — provisional logged differences and cycle coverage in the plugin.

- [ADR-0065 — Athlete-approved training weeks in chat](ADR-0065-chat-training-weeks.md) — proposed draft, review and activation for Today.

- [ADR-0064 — Daily programming and adherence](ADR-0064-daily-programming-adherence.md) — proposed Today history, acceptance and explicit workout links.

- [ADR-0063 — Review and record supervised training in chat](ADR-0063-reviewed-training-in-chat.md) — Today, reviewed sessions, linked completions and monthly evidence.

- [ADR-0057: Personal records from completed rep-max sets](ADR-0057-personal-record-rep-maxes.md) — exact lift and rep count, workout capture projections, history backfill, and release compatibility.

- [ADR-0052: Start the daily draft after saving Today](ADR-0052-start-draft-after-today-check-in.md) - verified save trigger, native ChatGPT handoff and rest-day drafts.

- [ADR-0051: Five-point Today check-in](ADR-0051-five-point-today-check-in.md) - exact ratings, original relative answers and cached-widget compatibility.

- [ADR-0050: One workflow for daily training drafts](ADR-0050-one-daily-session-drafting-workflow.md) - daily authoring, stored check-in and explicit safety holds.

- [ADR-0049: Draft today’s session in chat](ADR-0049-today-session-drafting.md) - fixed-window evidence and validated display for chosen-LLM drafts.

- [ADR-0048: Saved daily check-in for SociusFit Today](ADR-0048-saved-today-check-in.md) - owner and local-date persistence with shared coaching readback.

- [ADR-0047: WHOOP webhooks and reconciliation](ADR-0047-whoop-webhook-reconciliation.md) - paginated overlap, signed owner updates, provider-version ordering, and Today refresh.

- [ADR-0046: One-day guidance in SociusFit Today](ADR-0046-today-check-in-guidance.md) - an ephemeral owner check-in, current goals and recent work inform today's advice inside the private widget.

- [ADR-0045: Structured repetition source](ADR-0045-structured-repetition-source.md) - bounded source phases on existing performed sets, external raw artifact and separate derived summaries; no SQL migration.

- [ADR-0044: ChatGPT activity record operations](ADR-0044-chatgpt-activity-record-operations.md) - default-off typed workout/nutrition writes over installed capture RPCs, direct record/recovery reads and next domain slices.

- [ADR-0042: Gated owner nutrition photo pilot](ADR-0042-gated-owner-nutrition-photo-pilot.md) - local preparation with private derivative, one provider attempt and unreviewed canonical estimate; activation remains blocked.

- [ADR-0041: Authenticated owner WHOOP cron GET](ADR-0041-owner-authenticated-whoop-cron-get.md) - approved owner-only GET correction; existing bearer secret before privileged work, unchanged POST and daily UTC schedule; release/runtime evidence separate.

- [ADR-0040: Owner-pilot WHOOP timing](ADR-0040-owner-pilot-whoop-timing.md) - proposed preparation only; nullable provider snapshots, simple fixed owner filter and unchanged jobs/authorization/legacy dates. No production migration or release authority.

- [ADR-0039: Chosen LLM programming and durable Socius context](ADR-0039-chosen-llm-and-durable-context.md) - accepted target with incremental release gates; embedded authoring remains legacy behavior until separately retired, with historical records preserved.

- [ADR-0038: External context authorization](ADR-0038-external-context-authorization.md) - deployed owner pilot with one factual read tool, broader credential rights and bounded verification; refresh/browser qualification remains open.

- [ADR-0034: Independent set RIR](ADR-0034-independent-set-rir.md) — nullable actual RIR alongside RPE, exact legacy requests and compatible completion; local authenticated storage verified, browser/hosted gates remain.
- [ADR-0033: Effort-led reviewed work](ADR-0033-effort-led-reviewed-work.md) — uncapped effort targets and explicit optional work; local storage verified, newer browser proof remains.
- [ADR-0032: Reviewed dose and complete-week reconciliation](ADR-0032-reviewed-dose-week-reconciliation.md) — preserve historical evidence, accepted base and proposed trial with dated source linkage.

- [ADR-0030: Atomic resolution of reviewed session requests](ADR-0030-reviewed-request-resolution.md) — recover a saved receipt or fence the original request before deliberate replacement.
- [ADR-0031: Qualitative preparation recovery](ADR-0031-reviewed-qualitative-recovery.md) — preserve as-needed rest separately from conditional time estimates.

- [ADR-0030: Atomic resolution of reviewed session requests](ADR-0030-reviewed-request-resolution.md) — recover a saved receipt or fence the original request before deliberate replacement.

| ADR | Title | Status |
| --- | --- | --- |
| [ADR-0001](ADR-0001-ai-surface-taxonomy.md) | AI-Surface Taxonomy and the Compute-vs-Compose Boundary | Accepted |
| [ADR-0002](ADR-0002-food-photo-eval-golden-set.md) | Food-photo eval golden-set composition and harness design | Accepted |
| [ADR-0003](ADR-0003-adaptive-coach-state-and-authority.md) | Adaptive coach state, memory, and authority boundaries | Accepted |
| [ADR-0004](ADR-0004-fast-nutrition-logging-and-food-provenance.md) | Fast nutrition logging and food-fact provenance | Accepted |
| [ADR-0005](ADR-0005-automatic-meal-photo-native-ingestion.md) | Automatic meal-photo native ingestion boundary | Accepted |
| [ADR-0006](ADR-0006-layered-adaptive-programming-evidence-and-memory.md) | Layered adaptive-programming evidence and memory | Accepted |
| [ADR-0007](ADR-0007-rolling-weekly-adaptive-programming.md) | Rolling weekly adaptive programming | Accepted |
| [ADR-0009](ADR-0009-daily-action-navigation.md) | Daily action navigation | Accepted |
| [ADR-0010](ADR-0010-low-touch-entry-and-feature-retirement.md) | Low-touch entry and Leaderboard retirement | Accepted |

- [ADR-0014: Confirmed exercise preferences](ADR-0014-exercise-preference-memory.md) — versioned favorites, correction, and programming boundaries.

- [ADR-0021: Capture and personalized coaching contracts](ADR-0021-capture-and-personalized-coaching-contracts.md) — accepted local implementation; capture, intent, evidence and refresh boundaries. Numbers through 0020 are reserved by experimental worktrees.

- [ADR-0022: Evidence-conditioned coaching proposals](ADR-0022-evidence-conditioned-coaching-proposals.md) — shared selected evidence, bounded whole-record projection, and staged proposal authority.

- [ADR-0023: Transactional coaching context revisions](ADR-0023-coach-proposal-context-revisions.md) — source mutation checks for unaccepted rolling drafts and preserved accepted replay.

- [ADR-0024: Explicit training direction reconciliation](ADR-0024-explicit-training-direction-reconciliation.md) — current intent and setup yield a confirmed replacement or explicit supported-scope boundary.

- [ADR-0025: Accepted week decision origin](ADR-0025-accepted-week-decision-origin.md) — preserve why an accepted replacement was chosen without treating that history as a new recommendation.

- [ADR-0026: Bounded evidence retrieval fidelity](ADR-0026-bounded-evidence-retrieval-fidelity.md) — explicit provenance/exclusions, confirmed-outcome lookup and deliberate older performed-work retrieval.

- [ADR-0027: Signal facts before prescription changes](ADR-0027-signal-facts-before-prescription-changes.md) — improved outcomes retain accepted work; source-linked sensor coverage and working evidence support review without numerical authority.

- [ADR-0035: Supervised programming scope](ADR-0035-supervised-programming-scope.md) — locally accepted design for athlete/program enrollment, authenticated exact-content review and database-enforced access/recovery; implementation remains disabled.

- [ADR-0029: Fractional workout effort and failed-save recovery](ADR-0029-fractional-workout-effort-and-failed-save-recovery.md) — exact session effort, transactional migration and owner-locked no-write proof without reopening failed identities.

- [ADR-0054: Save today’s training session](ADR-0054-save-today-training-session.md) — proposed owner-scoped persistence of a validated draft for the current local day.

- [ADR-0055: Routine production release authority](ADR-0055-routine-production-release-authority.md) — Codex-owned routine releases with protected merge, production verification, and an eligible fallback.

- [ADR-0058 — Verify workout saves at the source](ADR-0058-workout-save-outcomes.md) — proposed single-owner outcome journal and replay boundary for AI Ops Center.

- [ADR-0060: Dated body composition in Nutrition](ADR-0060-dated-body-composition.md) — owner-scoped manual weigh-ins, dated trends and calorie log coverage.

- [ADR-0062 – Correct a linked coaching goal](ADR-0062-linked-coaching-goal.md) — one owner transaction for an event-linked goal and its legacy wording.

- [ADR-0068 – Date WHOOP scores by the local wake day](ADR-0068-whoop-local-day.md) — shared freshness rules for coaching, Today and session drafts.
