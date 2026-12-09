# ADR-0061 - WHOOP cycle energy

**Status** Proposed for release
**Date** December 8, 2026

Store WHOOP's cycle estimate in the existing owner cycle row. Preserve original
kilojoules without rounding, the provider cycle ID, interval, offset, score
state and provider update time. Manual sync, hourly reconciliation and the
recovery webhook keep the same writer. A newer provider snapshot wins.
A repeat of the same scored version can fill a missing energy value when
the stored interval and offset match. This leaves the other fields intact.

Nutrition Trends and coaching share an owner-scoped read of timed cycles.
A cycle belongs to the window by its start. A closed estimate qualifies only
when the full interval is inside the window. Open cycles in the current window
can show an estimate so far. Historical or malformed bounds and missing energy
cannot establish a completed estimate. The coverage reports saved timed cycles.
Device wear and completeness of food intake remain unknown.

Meals and weigh-ins retain calendar dates. Coaching uses descriptive trends
with interval and coverage context. An energy balance or calorie target change
is outside this contract. The collection continues to use the existing bounded
reconciliation. Older cycles require a separate, deliberately scoped re-fetch.

A separate integration or calendar-day energy table would introduce competing
records and would require assuming a distribution of energy inside each cycle.
The projection uses the provider's own interval and derives kcal on read.

The precision migration widens a limited numeric column if needed, preserving
stored values, policies and conflict keys. It cannot recover fractions lost
before the change. Release requires checking the target catalog and rollback
compatibility before applying any database migration.
