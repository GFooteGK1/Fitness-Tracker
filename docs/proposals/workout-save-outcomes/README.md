# Workout-save outcome feed v1

SociusFit owns the workout, verification and source repairs. AI Ops Center owns replay consumption, incident deduplication, filing and issue readback. This contract implements the [pilot agreement](https://github.com/GFooteGK1/ai-ops-center/blob/45116f24e7dc8dc3880acc9389916f044e4852cc/docs/FACTORY.md).

## Reading the feed

Use HTTPS `GET /api/ops/workout-save-outcomes?after=0&limit=50` with the dedicated replay token in the Authorization bearer header. The deployment fixes one owner and environment. Start at string cursor `"0"`. The limit is 1–100. A successful page has this shape, illustrated with synthetic values.

```json
{
  "events": [{
    "environment": "controlled",
    "workflow": "workout_logging",
    "reference": "e81d75eb-96c6-4144-adf0-4b701bb38413",
    "attempt_id": "fa774a10-ac57-4726-bd9c-8dd89f886a1e",
    "outcome": "verified",
    "request_status": "completed",
    "observed_at": "2026-11-29T18:14:03.120Z",
    "elapsed_ms": 38
  }],
  "next_cursor": "1"
}
```

Keep a checkpoint per feed and environment. Persist `next_cursor` only after durably consuming the page. On failure, retry the old cursor. New attempts can extend a previously short page. Already published events are immutable. An empty page returns the supplied cursor. Treat malformed pages, HTTP errors or a source-reported coverage gap as grounds to pause and reconcile. Responses use private, no-store caching.

| Field | Meaning |
| --- | --- |
| `environment` | `controlled` for synthetic qualification or `production` for the approved live owner |
| `workflow` | `workout_logging` |
| `reference` | Random source-assigned UUID stable across attempts for one owner, environment and intended save |
| `attempt_id` | Fresh server UUID per invocation. Deduplicate replay by environment and attempt ID. Group incidents by environment, workflow and reference. |
| `request_status` | `completed` for a successful tool result, `rejected` for a 4xx-equivalent tool error, `unconfirmed` for other errors. Describes what the server returned or attempted to return. Delivery to the client can be unknown. |
| `outcome` | `verified`, `confirmed_duplicate`, `confirmed_mismatch` or `unverified`, from persistent source evidence |
| `observed_at` | UTC time of the source assessment |
| `elapsed_ms` | Monotonic milliseconds from tool entry through its write result or error. Excludes subsequent source verification, journaling, network delivery and incident filing. |

## Evidence and coverage

Coverage starts with schema-valid MCP `create_workout` calls after the authenticated database user matches the verified principal and configured owner. Recovery reads, amendments, other tools, other athletes, and requests rejected before admission produce no event. A client must retain its original request UUID and exact arguments across acknowledgement loss. A different UUID denotes a new intention, even for identical content. Each admitted call gets a distinct attempt. The source keeps the request key, account, workout date, receipt, entity IDs, provenance, workout text and measurements private.

The source compares the original command fingerprint and frozen content with the committed child receipt. It verifies that the parent's entities, child attribution, first-revision snapshots and actual owned workout rows agree. The snapshot can contain an overlay of the submitted workout, so the actual workout row is read independently. A single complete canonical first revision that contradicts the intended facts gives `confirmed_mismatch`. Two or more distinct canonical workouts and matching snapshots attributed exclusively to this operation give `confirmed_duplicate`. Missing evidence, conflicting attribution, snapshot-only discrepancies, incomplete query counts, timeouts, or a subsequently amended or removed record give `unverified`. An uncertain tool response can still have a verified saved outcome.

The journal assigns a commit-ordered cursor per feed and accepts an exact repeat of an append under the original attempt ID. It rejects conflicting repeats. Prolonged outages or process termination between the workout commit and journal write can leave missing observations. The source logs a failed journal acknowledgement with the opaque attempt ID. An empty feed is insufficient evidence of inactivity.

## Activation and recovery

The source qualification on November 29, 2026 used two synthetic accounts and disposable PostgreSQL with the capture and rep-max SQL installed. The signed-bearer MCP test invoked the registered tool and read its result through the HTTP replay route. The focused four-suite run passed 186 tests. Independent checks reproduced the wrong-day canonical write despite its correct-looking snapshot, conflicting duplicate attribution, missing evidence, and denial of journal access to ordinary database roles. To reproduce:

```sh
npm test -- test/coach/workout-save-outcomes.test.ts test/coach/activity-record-tools.test.ts test/auth/coaching-oauth.test.ts test/coach/coaching-context-mcp.test.ts --maxWorkers=2
```

1. Reconcile the SociusFit production migration ledger, branch runner and catalog against [the staged SQL](journal.sql) before installing it as a reviewed migration. It adds a private schema, two tables and two service-only RPCs. No workout backfill is required.
2. Following approval, bind `SOCIUS_WORKOUT_OUTCOME_OWNER_ID` to Greg's verified Supabase Auth subject and set `SOCIUS_WORKOUT_OUTCOME_ENVIRONMENT=production` on the SociusFit production deployment. The production label also requires `VERCEL_ENV=production`. Keep separate synthetic credentials and owner bindings for controlled deployments.
3. Provision a random, feed-only `SOCIUS_WORKOUT_OUTCOME_REPLAY_TOKEN` through the approved secret stores for SociusFit and the AI Ops Center reader. The accepted format is 32–256 base64url characters. Keep the Supabase service credential inside SociusFit. The reader takes no account selector.
4. Verify an authorized live observation and its replay before claiming live coverage. A disabled feed answers 404. Missing or incorrect replay authorization on an enabled feed answers 401, invalid parameters answer 400, and unavailable evidence storage answers 503. To pause the source, disable its binding and redeploy with approval. Preserve the cursor and journal for recovery.
