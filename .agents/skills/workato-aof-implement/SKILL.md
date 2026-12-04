---
name: workato-aof-implement
description: Implement Workato's Autonomous Operations Framework (AOF) error handling for a nominated project, end to end. Use when the user runs /workato-aof-implement or asks to add AOF, error codes, error handling, try/catch with pub/sub, or Teams/Slack/email failure alerts to a Workato project. Asks which hydrated project (or hydrates a new one), the dev/test and prod destinations for whichever notification channels that workspace's AOF install actually supports (discovered from its Error Notification recipe, not assumed), confirms the AOF framework project is installed, hydrated and healthy (and tells the user what to fix), walks through the error codes one by one asking which of the available channels (or log only), then builds everything in dev (codes, classifier, wiring, tests), writes the prod lookup rows only, and finishes by telling the user it is ready for the prod push in the UI.
---

# Implement AOF for a project

Slash command **/workato-aof-implement**. It turns a project's silent or swallowed failures into classified alerts that reach the right people, using the AOF framework that is already installed in the workspace. It builds in **dev**, writes **prod lookup rows only**, and hands the recipe promotion to the owner in the Workato UI.

Read the references as you reach each phase (all in `references/` next to this file). Scripts are in `scripts/`; run them with `node` from the workspace root as `node workato-code-driven-dev/.agents/skills/workato-aof-implement/scripts/<name>.js` (the path below is shortened to `scripts/`).

## Ground rules

- **Signpost.** Before each phase print `Phase N/7: <what and why>`; after it say what happened (done, skipped, blocked).
- **Dev only for recipes.** Never push or deploy anything to prod. In prod you may read, and write lookup rows (phase 6) after the user confirms the values. Recipes, properties and the rules table reach prod through the owner's UI deploy.
- **wk safety.** Always pass the project's profile explicitly (`--profile <name>`; run `wk auth list` first and confirm it matches the workspace; never `wk auth switch`). `wk push --dry-run` before every push and check the list; never `--force`. Re-pull after anything changed in the UI. If the profile is missing, stop and ask.
- **Auth failures do not retry.** If an MCP authenticate or login fails once, stop, tell the user, and wait.
- **Names, not IDs.** Say recipes, tables and connections as they appear in the Workato UI; IDs only in brackets.
- **Secrets.** Tokens live in environment variables only. Never print them, ask for them in chat, or write them to a file.
- **Confirm before anything outward or hard to reverse:** messages sent to channels or inboxes (tests), changes to shared AOF recipes or account properties, starting or stopping recipes in prod, deleting anything. Draft, do not send, any message to people; synthetic test alerts need a warning to the channel owners first.
- **Flag ambiguity.** If an answer is unclear or only a partial match (two similar projects, an unrecognised channel), ask instead of guessing.
- **Customer-neutral repo.** This skill lives in a public repository. Never write a customer's names, IDs, channel IDs or addresses into any file under `workato-code-driven-dev/`. Project-specific plans, logs and rule CSVs go in the user's own workspace, beside the project's other docs (ask where).
- **Do not retire, delete or restructure recipes** unless the user asks; record such ideas as findings for the owner.
- Never commit or push to git unless asked; if asked to commit, confirm which repository.

## Phase 1/7: Ask the questions

First check the workspace: run `wk auth list`, read `Workspace Projects/.wk/wk.toml` (the `[[sync]]` entries are the hydrated projects), and confirm the Developer API MCP is connected (`/mcp`). If setup was never done, point the user to `/workato-setup` and stop.

Then ask, in this order (use the questions tool, a few at a time):

1. **Where to implement?** Offer each currently hydrated project (by UI name), or **hydrate a new one** (add a `[[sync]]` block and `wk pull`, or `npm run hydrate:projects -- "<name>"`; see the `workato-cli-orchestrator` skill). If the project is new to you, hydrate it and read its folder layout (triggers, functions, utilities) before continuing.
2. **Which project is the AOF framework?** Suggest the likely one (a project of `AOF | ...` recipes) and have the user confirm; hydrate it if it is not.
3. **Project prefix** for the error codes: 2 to 5 letters, matching the `[XXX]` in the project's recipe names (suggest it).
4. **Which environments exist?** The dev workspace profile, and whether a prod workspace is reachable through MCP (needed to read prod and for phase 6).

**Do not ask which notification channels to use yet.** AOF is configured differently in every workspace, so the options come from this install, not from a fixed list: phase 2 reads the installed Error Notification recipe and reports what it supports, and only then do you ask for destinations.

## Phase 2/7: Confirm AOF is installed, hydrated and healthy

Follow `references/aof-readiness.md`. Find and **confirm the AOF project with the user**, hydrate it if needed, then check every item (recipes and their running state, topic, lookup tables and `aof_default` rows, connections, Error Notification branches for the channels chosen, properties, collation schedule, recent job health), in dev and then prod (read only).

**Discover the notification options from the install.** Run `node scripts/aof-channels.js "<hydrated AOF project folder>"`. It reads the Error Notification recipe and lists every notification type it branches on (the values allowed in LT-002 "Notification Type"), whether each branch is really implemented, a placeholder, disabled or empty, which connector it uses, whether it uses the LT-002 Receiver, hard-coded addresses or user lookups that would break it, the LT-002 columns, and the AOF properties present. Read the recipe itself for anything the script cannot tell (what the Receiver must contain for each type, any extra columns, extra branches). Prod may differ from dev: run the same check on the prod copy if it is hydrated, or read the prod recipe through the MCP.

**Then ask for destinations, only for the types this install offers**, as a dev/test value and a prod value for each (for example a channel ID for a chat type, an address for email; the format comes from what the branch does with the Receiver). If the user wants a channel the install does not offer, or one that is only a placeholder, explain the gap and give the options: use an offered channel, or extend Error Notification (a shared recipe: owner's agreement, dev push, regression test of the other branches, UI promotion). Do not extend it without a clear yes. Echo the destinations back as a table and get a yes; never mix dev and prod values.

Report a table: **item, state, recommendation, who does it**. Fix what the API or CLI can fix, with the user's go-ahead (for example start a stopped AOF recipe, set the throttle properties, correct the collation cron by `wk push`). For everything that needs the UI (re-authorising a connection, adding a Slack branch, anything in prod), tell the user exactly what to do, in UI names, and wait for confirmation. **Do not continue past a blocking item.**

## Phase 3/7: Understand the project

Read the project's hydrated recipes and its job history (failed jobs, grouped by recipe, step and error class; see `references/error-codes.md`). For each recipe, run `node scripts/aof-wire.js inspect <file>` and note: trigger type (schedule, webhook, app event, callable function, genie), current try/catch handling, whether it is called async, whether it returns a result to a caller, side effects, and disabled steps. Classify each recipe: **real-time wiring**, **leave alone** (covered by its caller, or nothing a try can catch), or **utility** (collated report only, or keep stopped). Present this as a table and flag anything that already publishes to AOF.

## Phase 4/7: Design the error codes with the user

Follow `references/error-codes.md`. Propose a code list from the starter set plus what discovery found, then **walk through every code with the user, one at a time or in small batches**: what it covers, which recipes use it, severity, recovery (default no), and **where it should alert: an offered channel, several, or log only**. Recap the confirmed table. Write it, with the recipe-to-default-code map, to the project's AOF plan document (ask where; create `AOF Error Handling.md` beside the project's docs if there is none). Get an explicit yes before building.

## Phase 5/7: Build everything in dev

Do these in order, with the checks in each reference, and keep a dated progress log (`AOF Error Handling Implementation.md`) as you go.

1. **Codes.** Write LT-001 and LT-002 rows to dev with `scripts/aof-rows.js` (dev/test destinations; one LT-002 row per destination per code, using the Notification Type values found in phase 2; `aof_default` if missing) and read them back. See `references/lookup-rows-and-prod.md`.
2. **Classifier.** Create `[XXX] LF | 002 Classify error` and the rules table, push, start it, load the rules. See `references/classifier.md`.
3. **Wire recipes** in small batches with `scripts/aof-wire.js`, smallest blast radius first; lint, dry-run, push, and confirm everything that was running still is, after each batch. See `references/wiring.md`.
4. **Collation rows** in LT-004 only where the plan calls for them (a `Report` row for schedules, or `Job error code` for recipes that do not publish real-time).
5. **Test** as in `references/testing.md`: warn the channel owners first, then a synthetic event per notification type in use (and a log-only code), the throttle, and a controlled failure where a safe one exists. Say clearly which recipes were wired but not run live.
6. **Re-pull** the project (`wk pull`) so the local copy matches, and tell the user what to commit (ask which repo).

## Phase 6/7: Update the prod lookup tables (rows only)

Follow `references/lookup-rows-and-prod.md`. Read prod LT-001, LT-002 and LT-004 first; show the user the exact rows to be written (prod destinations only, prod recipe IDs looked up by name) and **get a yes**; write them (REST with a prod token, or the temporary-recipe method which you delete afterwards); read every table back and compare with dev. Do not touch prod recipes, properties or the collation schedule: list those as owner actions.

## Phase 7/7: Hand off for the prod push

Tell the user, in plain words, that **dev is complete and prod rows are in, and it is ready for the prod push in the UI**. Give them:

- the assets to deploy, by UI name (the wired recipes, the classifier function, the rules table, and any AOF project change), and in what order;
- what to do straight after the deploy (a deploy stops the recipes it updates: start functions first then their callers; load the rules CSV into the prod rules table, which arrives empty; re-test one alert in prod; confirm the rows);
- what was **not** done or not tested live, findings for the owner, and open decisions (who owns the alerts, severity sign-off, any shared-recipe changes such as a Slack branch);
- where the plan, log and rules CSV are.

Offer to restart the prod recipes and load the rules once they confirm the deploy is done.
