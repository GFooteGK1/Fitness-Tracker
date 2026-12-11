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

## ChatGPT Nutrition candidate

The write candidate uses the same owner-scoped `daily_targets` and `body_composition_measurements` tables. The review card shows the existing and proposed values, then the athlete can confirm the exact proposal in the card. The model cannot see the confirmation tool or the signed proposal under the MCP Apps host visibility contract. Direct MCP authentication still uses the existing owner session and OAuth scope. The signed proposal expires for new writes after 15 minutes.

A plugin weigh-in can omit body fat. The web retains its body-fat requirement for new entries and can correct a saved weight-only entry. Unknown body fat is SQL null. The canonical weight remains kilograms. New plugin entries keep the named measurement time zone and entered weight unit, and corrections retain the provenance of untouched fields. Existing entries retain null provenance where it was unavailable. The new revision columns identify the current saved changes and detect interference from other writers. They do not store a history of superseded values.

A separate plugin data store would require synchronization with the web and reconciliation after uncertain saves. Keeping one record with a revision check also lets the plugin recover a lost response from verified readback. For a new weigh-in, the proposal's stable identifier prevents duplicate inserts when the original proposal is retried. If that entry has since changed, the card directs the athlete to the existing entry.

The candidate uses the existing write flags, `SOCIUS_MCP_NUTRITION_WRITES_ENABLED`, and a server-only `SOCIUS_MCP_NUTRITION_PROPOSAL_KEY` of 32 random bytes encoded as 64 hexadecimal characters. Keep the feature off until the additive migration and nullable readers are deployed together. Apply and verify the migration before the compatibility deployment. Deploy the nullable readers with the plugin write flag off, verify that deployment, and retain it as a rollback target before enabling the flag and redeploying. Turn off the Nutrition write flag to stop new plugin writes and retain the nullable readers if weight-only rows exist.
