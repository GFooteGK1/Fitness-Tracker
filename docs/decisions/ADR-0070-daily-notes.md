# ADR-0070 · How I feel in chat

Proposed January 1, 2027 · Fitness-Tracker-8no

The five check-in ratings require explicit athlete answers. A spoken
observation can stand alone, and several can belong to the same day.
Keep each observation in the athlete's words in coach_daily_notes.
Saving an observation leaves ratings, coaching requirements and session
drafts untouched. Offer the five ratings separately.

Use the existing Today owner and write gates. Require a local date, named
time zone and request UUID. Verify the saved fields on readback, including
after a duplicate request. A changed report with the same key conflicts.
Only owners may read and insert their notes through authenticated access.

Show up to ten recent entries as plain text in Today widget metadata.
If that read fails or exceeds the response budget, keep the dashboard
available and label the notes unavailable. Keep the v30 resource usable.

The additive migration has no backfill. On application rollback the old
code ignores the table. Keep any saved observations intact. Database
recovery requires its own review and authorization.
