# 0064 - Daily programming and adherence in chat

- **Status:** Proposed
- **Date:** 2026-12-21
- **Deciders:** Greg (product scope), Codex (implementation proposal)

## Context

Today replaces the previous prescription and clears it when readiness changes.
The reviewed-week schedule and a standalone chat workout have separate identities.
A calendar date cannot establish which prescription an athlete followed.

## Decision

Postgres journals actionable Today saves, pins one explicit acceptance per owner and local date, and links a reported workout to that revision within the existing capture transaction.

## Consequences

- Presentation means a validated prescription made available in Today. A saved version can survive a lost response. It does not prove the athlete viewed it. Previews and read-only reopens have no effect.
- Count one decision per presented day. Compare the first and accepted prescriptions, retain intermediate feedback and keep subsequent execution separate. Rest decisions count, but full rest is excluded from workout coverage.
- Preserve the accepted version through check-in invalidation. A new safety assessment can hide the draft. Later saves cannot rewrite an accepted prescription. No historical decisions are inferred.
- Explicit event mappings identify substitutions, extras and skips. Corrections that invalidate the original mapping require review. Missing actuals remain unknown. Keep reviewed-week execution on its own path.
- The additive migration needs separate deployment approval. Apply schema before code. On application rollback the old client can still read current drafts and standalone history. The accepted-day guard continues to protect history. Preserve all evidence during forward repair.

## Alternatives considered

Embedding history on the check-in would lose it on invalidation and grow every Today read.

Linking the most recent workout on the same date could attribute unrelated training or a second session to the prescription. Saving a link after workout commit would also allow partial success.
