# ADR-0067 - Coordinate WHOOP renewal across requests

- **Status:** Accepted
- **Date:** 2026-12-31
- **Deciders:** SociusFit maintainers

## Context

[WHOOP rotates refresh tokens](https://developer.whoop.com/docs/developing/oauth/) and recommends requesting offline access again at renewal.
Scheduled sync, webhooks and interactive requests can reach expiry on different servers.
Checking for a changed grant only after contacting WHOOP allows several callers to spend the same token.
A successful rotation that never reaches storage can leave the connection unusable.

## Decision

The WHOOP token service conditionally updates the existing token row before renewal and saves the rotated pair only against that claim.

## Consequences

- The row's update time also records renewal attempts. A recent update defers competing attempts for 30 seconds. Healthy grants bypass renewal.
- Every writer replacing a grant must advance its update time or expiry. The conditional write matches owner, row ID, prior expiry and update time, keeping token values out of request URLs.
- The owner filter and trusted client remain mandatory for scheduled and webhook reads. Interactive requests use their authenticated client under row-level security.
- Waiters can reuse a completed rotation. A stalled attempt can temporarily delay sync. The provider call has a shorter timeout than the claim.
- Only the guarded database write can be retried with the same pair after an uncertain save. Losing the provider response or crashing before persistence can still require reconnection.
- No schema or schedule change is needed. An older application can still read the same encrypted fields.

## Alternatives considered

An in-process promise would leave separate serverless instances racing each other.

A dedicated lease table would support more detailed coordination but would require new database objects, policies and a migration for one conditional update.
