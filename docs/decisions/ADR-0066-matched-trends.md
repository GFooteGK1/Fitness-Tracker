# ADR-0066 — Matched WHOOP periods in Nutrition Trends

**Date** December 24, 2026
**Status** Accepted for the ChatGPT Trends chart

This supersedes the chart comparison, target band and logged difference
rules in [ADR-0061](ADR-0061-whoop-cycle-energy.md). Its storage, provenance,
correction and calendar rules remain in effect.

The previous weekly target could dominate the vertical scale. Pairing
calendar intake with whole cycles also moved late meals to the other side
of a weekly boundary. Daily and Weekly now use a common zero baseline
and rescale together from the largest plotted kcal value in that view.
The history range is a secondary control for longer trends.

Use the saved [WHOOP cycle](https://developer.whoop.com/docs/developing/user-data/cycle/)
bounds and [cycle energy](https://developer.whoop.com/api/) in kJ divided
by 4.184. Keep the existing owner-scoped, half-open interval matching.
Only closed, scored, nonoverlapping cycles with available reviewed,
time-bound logged intake contribute to either side of a comparison.
Group whole pairs once by cycle start in the requested IANA zone, with
Monday as the first day. Never split at midnight or infer an eating time.
The number matched is relative to usable closed cycles. Short windows,
open cycles, missing dates, overlaps and gaps can make the group partial.

Subtract the displayed whole-kcal burn total from displayed logged intake
after summing each side. The signed result describes only matched logs.
It cannot establish physiological deficit or surplus. When nothing matches,
show available burn alone and withhold intake and difference. Keep the
calendar subtotal separate in details. Today, Nutrition Week, stored meals,
targets and web reads are unchanged.

The comparison is additive widget metadata computed before source trimming.
Keep the older Today resource URIs. A newer widget with old metadata
withholds the comparison. On application rollback, reload a new Today
tool response to recover the previous resource version.
