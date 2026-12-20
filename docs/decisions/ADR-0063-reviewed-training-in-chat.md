# ADR-0063 — Review and record supervised training in chat

Accepted December 20, 2026

The athlete uses chat or supported dictation to report work. Today shows the
current local schedule and saved evidence. A draft, an accepted week, an
athlete report and a linked workout each have their own identity. The web
account and reviewed training screens remain available.

Expose reviewed training only within the existing Today owner pilot when
activity, writes and supervised programming are enabled. Use the existing
authenticated user client, resource checks and reviewed HTTP handlers.
The assistant can inspect an issued proposal, show it to the athlete and
submit explicit acceptance with its original identifier. The chat tools
cannot issue programming, authorize enrollment or rewrite an old plan.

Require the scheduled local day for each reported set and completion.
Ask about overnight or moved sessions before proceeding through an applicable
review workflow. A set receipt confirms one report. Completion checks the
latest report identifiers and creates one linked workout through the existing
transaction. After uncertainty, read the original record and reuse the exact
request. Never log a second standalone workout as recovery.

Today v23 distinguishes accepted work and explicit rest from a missing or
unavailable schedule. It keeps the earlier widget route for cached clients.
Monthly adherence uses linked evidence. Exposure counts reviewed quantities,
and a missing denominator or comparable goal observation remains unknown.
No database change or new permission is required. An app rollback retains
the reviewed records and their web readback.
