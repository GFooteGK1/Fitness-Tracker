# 0065 - Athlete-approved training weeks in chat

- **Status** Proposed
- **Date** 2026-12-22
- **Issue** Fitness-Tracker-8g7

## Context

An athlete can have goals, constraints and completed workouts in Socius without
an assigned supervisor or a current proposal. The supervised acceptance path in
[ADR-0063](ADR-0063-reviewed-training-in-chat.md) needs an issued proposal.
Putting a plan into profile text supplies coaching context but leaves Today
without an accepted schedule.

## Decision

Let the athlete author a dated schedule with their chat coach. Keep the
supervised reviewer, enrollment, proposal and workout reporting rules intact.
Use the existing authenticated Today pilot and write controls. The server
verifies the owner and validates the entire week before calling a service-only
function. The table enforces owner-only reads and the coaching write pause.

1. Call `review_training_week` for a local Monday and IANA time zone. Check the
   current context, availability, recent work, constraints and playbook.
2. Call `save_training_week_draft` with the returned basis and seven ordered
   days. Each edit creates a revision. Reuse a request ID only for an exact
   retry. Drafts leave Today's schedule unchanged.
3. Reopen the saved week with `review_training_week`. Display the exact dates,
   dose, guidance and rationale. Request explicit approval for this revision.
4. Call `activate_training_week` with that revision and explicit approval.
   Read back the accepted result. The approval flag is the caller's assertion
   of athlete consent. It cannot prove what the athlete saw. If a response is
   interrupted, reopen the week before retrying.

## Consequences

- One activation per owner and Monday. Writes cover this week or next week.
  An earlier date, a saved Today prescription, an accepted day or a completed
  workout cannot be backfilled. A future week does not displace this week.
  After activation use daily adjustments. Weekly replacement is out of scope.
- A changed basis requires a fresh draft and review. An overlapping program,
  safety hold or overdue requirement can block activation. Today still checks
  the underlying program's safety evidence. A changed program takes precedence.
- Monthly review counts the effective dates and reports scheduled chat work
  separately. Only explicit execution links establish follow-through. Keep
  [daily acceptance](ADR-0064-daily-programming-adherence.md) independent.
- Deploy `20261222133000_chat_training_weeks.sql` with separate authorization
  before using the new app. Verify the ledger, RLS, grants and pause trigger.
  Refresh the installed connector and verify the three tools in a fresh chat.
  Reopen an empty week read-only. Exercise mutations only in an authorized
  test account or on a specific athlete request.
- Rolling the app back leaves all revisions intact. Older clients cannot
  display these weeks. Preserve the rows for authorized forward repair.
