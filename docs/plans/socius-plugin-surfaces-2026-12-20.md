# SociusFit plugin handoff · December 20, 2026

Updated January 1, 2027. [ADR-0071](../decisions/ADR-0071-dashboard-and-chat.md)
supersedes the data entry and chat handoff controls described below.

Greg confirmed this direction through Alfred at 6:31 p.m. CT. It applies [ADR-0039](../decisions/ADR-0039-chosen-llm-and-durable-context.md) to the athlete interface.

## Product direction

The installed plugin is the athlete’s primary view. The web app retains signup, account management, integrations, exports, hosting and fallback access. Socius owns durable data and calculations. The athlete’s chosen model uses authenticated scoped tools. Chat or supported dictation handles changes. Keep the next action clear, reveal detail on request and reuse review controls. A chat handoff alone never proves a save.

Slate & Olive replaces Warm Track. The shared plugin theme defines background, surface, ink, muted text and accent in that order. Light uses `#E9EEF5 #FFFFFF #00173F #515863 #476311`. Dark uses `#16191D #22252A #E6ECF5 #AAB2BF #D5F598`. Preserve status words, semantic colors and keyboard focus.

## Delivery sequence

Already released before this work were monthly review (#192), the Today schedule and structured working-set reporting (#212), and linked goal correction (#213). Leave accepted snapshots, goals and workout history intact.

1. **Today and Current Plan** use the accepted week covering the local date. Only a verified full manifest establishes rest. Show missing and unavailable schedules separately. In chat, inspect an eligible proposal before explicit acceptance, request revisions there, and finalize reported work against its scheduled session once. A draft does not establish acceptance.
2. **History** shows the latest saved workouts and meals for a chosen date. Expand a record for details, version and source. Ask for corrections in chat where enabled. Retrieve the exact owner record and revision before a change and refresh after confirmed readback.
3. **Training progress** in History separates current-month schedule links, resistance exposure, recent rep-max improvements and comparable goal outcomes. Nutrition and recovery have a compact snapshot and dedicated detail views. Count confirmed working sets once. Preserve missing roles, imported quantities awaiting review, partial weeks and unknown effort. Do not infer individual set effort from a ladder rating or infer goal improvement from volume.

These three slices and the shared inline cards form this release candidate. Verify the deployed plugin independently of browser fixtures. Physical iPhone, supported dictation and VoiceOver remain device checks until observed. Summary scores and broader web parity are outside this release.
