# ADR-0071 — View records in the dashboard and log in chat

Accepted January 1, 2027. Greg chose to start this change during the silent
nudge pilot. The pilot schedule and its acceptance checks stay separate.

## Decision

Use Alfred or ChatGPT for conversation and entry. Open Today from chat
with the existing dashboard link. Today, History and Nutrition support
navigation, filters, disclosure and refresh. They do not collect answers,
submit writes, send messages or start drafts. The standalone web app is
outside this change.

Today reads food totals from the same local-day Nutrition response used by
the detail view. Missing coverage stays unknown. An older response must
never replace a newer one. Refresh after a save to see the current values.

## Logging

Treat clear personal reports of consumed food, completed training, measured
weight or how the athlete feels as instructions to log. Resolve material
ambiguity in chat. Preserve scheduled workout matching, owner checks,
write gates and save receipts. A wellness note keeps the athlete's words.
Offer the five ratings separately and never infer them from a note.

Start the check-in with a chat prompt. Only save a formal check-in on
request with five explicit ratings. Drafting requires its own intent.
Both check-in tools are model-only. The separate confirmation card in chat
still protects measurement corrections and target changes.

## Compatibility and verification

Publish today-v32 and serve the new viewer for prior resource aliases.
Reopen a cached dashboard and refresh the tool catalog after deployment
or rollback. The previous release can use the same records and schema.
Exercise empty, partial, unavailable and saved states, overlapping refreshes,
local midnight, and mobile navigation with fixtures. Verify actual reads in
the connected client. Reserve live save verification for real reports.
