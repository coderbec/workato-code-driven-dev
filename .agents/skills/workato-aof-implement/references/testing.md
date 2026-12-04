# Testing and rollback (phase 5, end)

Tests post **real messages** to the configured channels and addresses. Tell the owner or the channel before the first one, and label every synthetic event ("SYNTHETIC TEST - ignore").

## Tests, in order

1. **Rows.** Read LT-001 and LT-002 back; every code the recipes can publish is in LT-001; every code has a route in LT-002 (or is intentionally log only).
2. **Classifier alone.** Test-run `[XXX] LF | 002 Classify error` with a few messages: a known pattern, an unknown message (must return the default), an ignored one. Nothing is sent.
3. **End to end through the Master Orchestrator.** Publish a synthetic error for a new code (a one-off test recipe in the Utilities folder that publishes to the AOF topic, or `test_recipe` on the Master Orchestrator with a sample event). A recipe cannot be test-run while running: stop it for the test, then **restart it and confirm it runs**. Expected: log written, throttle check passes, the alert reaches the right channel or inbox with the description, severity and data flow filled in, and custom fields appear at the end. Send the same event twice to see the throttle suppress the second one (if the throttle is on). A log-only code must write the log and send nothing.
4. **A wired recipe with a controlled failure** where one exists without side effects (read-only, or a made-up record). Expect: the catch runs, the classifier returns the code, the alert arrives, the job ends **Failed**.
5. **Recipes with side effects are not run.** List them in the log as "wired, not run live".

## Rollback

Before the first push, commit the project's hydrated files in the user's own repo (ask which repo; never a public one) so every recipe has a known-good version. To undo a recipe: restore its file and `wk push` (dry-run first); Workato also keeps recipe versions. Lookup rows are removed by row ID. New assets (classifier, rules table) are deleted in the UI if abandoned. After any rollback push, check running states again.

## Progress log

Keep a dated log beside the plan (what changed, how it was verified, what was not run live, findings for the owner). It is the hand-over document.
