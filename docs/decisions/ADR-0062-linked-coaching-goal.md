# ADR-0062 – Correct a linked coaching goal in one owner transaction

**Proposed for separate migration approval, December 20, 2026**

Use `correct_linked_coaching_goal` only for the approved APEX Pull correction
to the existing event-linked goal and matching legacy wording. The tool shares
the coaching profile write flags and owner pilot
in [ADR-0053](ADR-0053-chat-coaching-profile-updates.md). Two independent
saves could leave different current goals after a conflict or interruption.

The caller reads `get_coaching_profile` and supplies only a stable request UUID
and the exact confirmed revisions of training intent v3, primary goal v6 and
constraints v21. The server fixes the event and Pull date to March 20, 2027
and corrects the high-handle trap-bar target to 30+ reps at 405 lb in 60 seconds.
It verifies the existing outcome ID, target, load, protocol, binding and stale
wording. It replaces only one shared event opening and one legacy repetition
phrase within the primary goal. Other outcomes, priorities, assessment and catalog links,
constraints and accepted plans stay intact. The unknown baseline and unsupported
assessment remain so. An athlete-reported simulation belongs in the statement.
The normal confirmation trigger timestamps the new revision and its goal sources.

The SQL function runs as the authenticated invoker with the existing owner RLS.
It uses the ordinary category locks, pause-aware requirement save and reviewed
memory correction. The requirement receipt binds the request UUID to the
intent update. The legacy correction key binds that UUID to a digest of all
revision preconditions and the fixed correction version. Both records must exist for replay.
A standalone save cannot be resumed as the second half of a correction.
The `zz_advance_coach_context_revision` trigger serializes owner memory changes
through commit. Under this lock, the function checks both stored replacements,
their revisions and the unchanged constraints row. Any exception rolls the
pair back, including the receipt and both review events. The tool checks the
full returned content against the independently read original revisions.

After an uncertain response retry only the original arguments. The receipt
identifies the saved pair even after later changes. Read the current profile
and coaching context separately before reporting the present goal. A dated
accepted plan still describes its original agreement.

## Release and recovery

Reconcile the target, migration ledger, runner and pending set under the
[migration release procedure](../migrations/README.md#migration-release-procedure).
The additive migration `20261220224700_linked_coaching_goal.sql` adds one
authenticated invoker function. It changes no rows, existing functions,
table grants or policies. Verify the active revision trigger, RLS and canonical
writer grants on the intended target. Install and verify this migration before exposing
the new tool. The previous application remains compatible. Application
rollback removes the tool from that app and leaves the function and confirmed
records in place. Function removal or a subsequent correction requires its
own authorization. Preserve history and reconcile uncertain receipts first.

Disposable coverage lives in `test/database/linked-coaching-goal.test.ts`.
