# ADR-0060 - Dated body composition in Nutrition

**Status** Proposed

**Date** December 8, 2026

## Decision

Store each self-reported weigh-in as an owner-scoped record with a local measurement date, kilograms, body-fat percentage, and a server creation time. Distinct weigh-ins may share a date. The client keeps an entry identifier when retrying a save, and the owner can correct the saved record. Profile continues to own its undated settings and supplies the display unit preference.

Nutrition Trends reads saved weigh-ins and the current configured calorie target. It aligns meals to the same calendar dates in the member’s browser time zone. When several weigh-ins share a date, the chart and change summary use the last recorded entry that day. History displays each saved entry.

Calorie comparisons include past local dates with usable meal totals. They report logged-day coverage, the average, and results within the saved tolerance. The target shown is the current target for the selected period. An empty date, partial retrieval, and logged zero calories have distinct states. A food log can cover only part of a day.

## Alternatives

A series in Profile JSON would couple weigh-in writes to profile edits and require whole-document coordination for retries and corrections. The existing Profile scalar has no measurement date. A dedicated table gives each weigh-in an identity, indexes by owner and date, and keeps the new feature independent of legacy Profile writes.

## Release and recovery

The additive migration introduces only the new table, its index, privileges, and owner policies. Existing Profile values and meal data require no migration or backfill. Follow the project’s migration release procedure before sending the candidate to any branch that could apply it. If an application rollback is needed, restore the previous compatible build and preserve any saved weigh-ins.
