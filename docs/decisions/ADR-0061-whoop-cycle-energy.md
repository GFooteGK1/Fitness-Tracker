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

## Longitudinal Nutrition read

The web Trends route and the read-only MCP tool use one request-scoped
projection of the saved records. The MCP tool supplies model-visible facts and
the Nutrition card calls the same tool after Trends is expanded. The tradeoff
is a bounded read on demand. There is no second history store to reconcile
after corrections. An unavailable source reports its own gap.

The canonical meal timestamp supplies the local calendar label used by the
food log. Only athlete-reported field provenance bound to the saved instant qualifies
for cycle matching. Earlier rows without the bound reference remain untimed.
Copied Quick Log timestamps stay untimed. A late report with an explicit eating time
belongs at that time. A dated report without an eating time remains in the
calendar log and makes overlapping cycles partial. Occurrence confirmation,
photo capture, and report time do not establish when the athlete ate. An
exact end boundary belongs to the following interval. Preserve original kJ
and provider bounds along with derived kcal. Never prorate or add workout
energy to a cycle estimate. The read supplies no energy balance.

The current nutrition target does not establish historical applicability.
An explicit correction uses the canonical meal identity and revision or the
manual measurement ID through its existing edit flow.

## Weekly Nutrition charts, December 13, 2026

The ChatGPT widget groups logged calories by Monday through Sunday in the
requested zone. Count each scored, closed WHOOP cycle once by its local
start date, including the whole estimate when it crosses Sunday night.
Exclude overlaps between known intervals and omit open cycles. An open
snapshot marks its own week partial without invalidating later intervals.
Mark short windows, incomplete logs and
gaps in cycle coverage. The two series share a weekly scale, not identical
observation intervals. The existing exact cycle comparison remains separate.

The shaded reference is the current daily calorie target times seven, plus
or minus five percent. It does not reconstruct past targets or change saved
tolerance. Chart metadata uses the complete owner-scoped read before the
correction list is capped. Weight and optional body fat use the latest
measurement on each local date.

## Plugin daily drill-down, December 17, 2026

Source: SociusFit Nutrition card `405ce59c-f05e-4679-9854-6daea82e114e`, revision 2.

The plugin's daily and weekly charts sum all valid saved calories by
local date, including meals pending review. Resolve corrections by meal ID
and latest unambiguous revision before aggregation. Estimates may be reviewed
or pending. The model receives the same daily totals before the correction
source list is trimmed. The existing period average still covers only fully
reviewed completed dates.

Show cycle estimates by local start date. A bounded cycle crossing into
the window is relevant only for detecting overlaps. Exclude its own data
from the result. Report freshness using the most recently started cycle,
with the existing 24-hour threshold for a window ending today. A correction
to an older record does not refresh that cycle. Only the cycle detail pairs
reviewed intake with burn for the same interval. Preserve timing uncertainty,
partial coverage and missing values. Do not calculate a net balance.
