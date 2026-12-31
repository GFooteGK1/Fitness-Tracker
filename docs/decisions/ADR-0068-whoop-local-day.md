# ADR-0068 - Date WHOOP scores by the local wake day

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

A successful sync can retain an older score. The UTC storage label can also roll
over before the athlete's day ends. [WHOOP recovery](https://developer.whoop.com/docs/developing/user-data/recovery/)
links to a sleep and cycle. We already retain the provider timestamps and IDs.

## Decision

The owner-scoped coaching reader and Today use one read-only projection. A
current score describes the requested local day as of its provider update.
Require a connected, eligible source and complete, scored provider timing.
Compare the day in the caller's offset with the day in the provider offset.
Withhold current status if those dates disagree.

- Use the end of the main sleep for the wake day.
- Require the same owner's sleep and cycle IDs and a matching retained recovery
  score for recovery. Use the linked wake day even when a later edit arrives.
- Require the same open cycle for strain and a provider update on the wake day
  at or after waking. Show the actual update time.

## Consequences

The card says Current only when all three qualify. Coaching can distinguish
individual current scores from gaps. A draft can cite the local date and
provider update for advisory recovery. No score establishes training readiness
or an exact observation time. Legacy rows stay conservative. There are no new
writes, scheduled jobs or database changes.
