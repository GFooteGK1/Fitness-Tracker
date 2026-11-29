# ADR-0058 - Verify workout saves at the source

**Proposed for the Greg-only pilot, November 29, 2026.** Tracking issue `Fitness-Tracker-2gt`.

## Decision

SociusFit verifies the authenticated MCP `create_workout` call and owns repairs to the save path. AI Ops Center consumes an allowlisted event and owns incident filing. A server-side account binding limits participation to one owner. Source verification uses the calling owner's database session. Only the journal adapter uses the server credential, after the owner check. The replay credential permits reading the configured feed.

The existing request ID identifies one intended save across retries. A new server UUID identifies each invocation. The verifier checks the request fingerprint, frozen workout, committed child receipt and immutable first revisions linked to that child. Two distinct, matching entity snapshots attributable to that operation establish a duplicate. Incomplete evidence yields `unverified`. Independent saves with equal content have distinct identities.

The journal assigns a random external reference per operation, owner and environment. It serializes appends within a feed so a consumer can checkpoint the last delivered cursor. Workout content, source request IDs, dates of workouts and athlete identifiers stay in SociusFit. Observation timestamps and attempt duration cross the boundary.

## Alternatives

Sending the saved tool response to AI Ops Center would disclose the workout and delegate the comparison to a consumer without the operation's complete revision history. Runtime logs alone have no source-owned replay cursor or retention contract. An outbound webhook would put receiver downtime on the delivery path and require a retry queue.

## Release and recovery

The service-role journal SQL is staged under `docs/proposals/workout-save-outcomes`. A separate decision is required to install the schema, bind the production owner and provision the replay credential. The application can run with observation disabled. Disabling the feed preserves both the journal and canonical workout records. A write response and a monitoring observation are separate evidence. A process interruption or unavailable journal can leave a coverage gap. An empty page cannot establish that no saves occurred.
