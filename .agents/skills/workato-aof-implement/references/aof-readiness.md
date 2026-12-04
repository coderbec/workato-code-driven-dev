# AOF readiness check (phase 2)

Implementing AOF for a project only works if the framework itself is installed and healthy. Check dev first, then prod (read only). Report one table: **item, state, what I recommend, who does it** (me by API/CLI, or you in the Workato UI).

## Find the AOF project

1. List projects from the Developer API MCP (`project_list`) and from `Workspace Projects/.wk/wk.toml` (the `[[sync]]` entries are the hydrated ones).
2. The framework is normally a project named like `[AOF] Autonomous Operations Framework` holding 13 recipes named `AOF | ...`. **Ask the user to confirm which project it is.** If none exists, stop: AOF has to be installed first (Workato's "Core AOF" package, installed from the Workato Automation Accelerators / Marketplace; the admin guide is the reference). Do not try to build the framework from scratch.
3. If it is not hydrated, hydrate it: `wk pull --profile <profile> --folder "<server path>"` from `Workspace Projects/` after adding a `[[sync]]` block to `.wk/wk.toml` (the `workato-cli-orchestrator` skill and `npm run hydrate:projects -- "<name>"` do this). Read it before assuming anything; the hydrated copy is the truth for how this install behaves.

## What to check

| Check | How | Healthy | If not |
|---|---|---|---|
| 13 AOF recipes exist | `recipe_list` on the AOF folder | Master Orchestrator, Pub Sub Integration Layer, Global Logging, Error Throttling, Project Level Notifications, Error Notification, Job Recovery, Individual Recipe Error Collation, Collation Orchestrator, Periodic Job Report, Super Admin Error Handling, Purge Rerun Logs, API Master Orchestrator | Missing recipes mean a partial install: stop and tell the user |
| Recipes running | recipe state | All running **except** the two `API | Master Orchestrator` recipes, which stay off unless something calls the API path | A stopped callee makes the Master Orchestrator fail at its call step. Start in dependency order: functions first, then the Pub Sub Integration Layer last. Starting recipes is allowed with the user's go-ahead |
| Pub/sub topic | `event_stream_topic_list` | Topic `AOF | PS-001 | AOF_Topic` exists | Topic ID differs per workspace; never copy an ID from another workspace |
| Lookup tables | `lookup_table_list` | LT-001 Global Error Code, LT-002 Global Error Notification, LT-003 Rerun logs, LT-004 Error Collation/Report Scheduler, Error Throttling Entries | Missing table: partial install |
| `aof_default` rows | read LT-001 and LT-002 | One row each, exactly the string `aof_default` | Add them (LT-001: Severity Medium, no recovery. LT-002: a notification route) |
| No blank cells | read the rows | LT-001, 002 and 004 rows have every column filled; a blank cell makes the AOF recipes themselves error | Fix or remove the row |
| Connections | `get_connections` | Recipe-ops connection, the connection each channel in use needs (chat, email, ticketing): all **connected** | The user re-authorises in the UI (no API for OAuth) |
| Error Notification channels | `node scripts/aof-channels.js <AOF folder>` and read the recipe | The types the user will use are implemented and working | See "Notification channels" below |
| Properties | `property_list` / `get_properties` | `Accl.AOF.throttle_switch`, `Accl.AOF.throttle_maxcount`, `Accl.AOF.throttle_expiry_duration`, `Accl.AOF.project_notifications_required`, `super_admin` (an email address) | Recommend values; set with `post_properties` once the user agrees. Suggested: throttle on, 10 identical errors, 60 minute window (the throttle key is recipe ID plus error code; Global Logging still logs every error) |
| Collation schedule | read `AOF | SCH | Collation Orchestrator` | Fires hourly or every few minutes | The package ships with `*/59 */24 * * *`, which only fires at 00:00 and 00:59. Recommend `0 * * * *` and change it with a `wk push` of that one file. LT-004 hours are matched in **Pacific time**. This recipe is shared by every project, so say so before changing it |
| Logging | `AOF | DATA | Error Logging` data table (or the Snowflake connection) | Exists and the Global Logging recipe succeeds | Check recent Global Logging jobs |
| Recent health | `job_list` on the Master Orchestrator and Error Notification | Recent successes; failures explained | **Error Notification with zero successes means no alert has ever been delivered**: find out why before building on it (a Teams or email connection problem is the usual cause) |
| Prod | same checks through the prod MCP, read only | Same recipes, tables and properties | Prod is changed only by lookup rows from this skill; recipes and properties there are promoted by the owner in the UI |

## Notification channels: discover, never assume

Each workspace's AOF install differs: a build may handle email only, chat tools, a ticket system, or a mix, and a branch may be a placeholder. `scripts/aof-channels.js` reads the hydrated Error Notification recipe and reports each notification type and its real state. Use its output as the only source for what you offer.

- **What counts as a type:** a branch of Error Notification that compares the notification type to a literal. The same literal goes in the LT-002 "Notification Type" column (case-insensitive: the recipe upper-cases and trims it).
- **Receiver:** read the branch to see how it uses the LT-002 Receiver (a channel ID, an address, a user principal name, nothing). That tells you what to ask the user for and in what format. Common examples: a chat channel ID, one email address per row (a code can have several rows), none for log only.
- **Placeholders and gaps:** a branch whose comment says "replace this action" is a placeholder, a disabled action does nothing, and an unknown type in LT-002 is silently not sent. Report these before the user builds on them.
- **Fragile bits:** a hard-coded address or a user lookup tied to one person's account breaks every alert on that channel when that account goes away. Report it and recommend the fix; the fix is a change to a shared recipe, so it needs the owner's agreement.
- **If the user wants a channel the install lacks:** explain the gap and give options: use an offered channel, or extend Error Notification with a new branch (shared by every project: dev push, regression test of the other branches, UI promotion).
- **A channel that is implemented may still not work:** check recent Error Notification jobs for successes on that branch, and send a synthetic test (phase 5) before declaring it ready. Zero successes means no alert has ever been delivered.
- **LT-002 Project column:** if `project_notifications_required` is `true`, Project Level Notifications first matches the Project column against the project folder name (second segment of the failing recipe's path); rows that match are notified, otherwise it falls back to rows for the error code. Check which model is installed and tell the user. Row structure for other columns comes from the LT-002 schema the script prints.
- **Getting a chat channel ID:** if the user does not know it, a temporary utility recipe in the project's Utilities folder can list channels with that chat connector (delete it afterwards), or the ID can be read from the channel's link. This is connector specific; check the connector's actions.

## Say what you found

End the phase with the table and a short list: **blocking** (must fix before wiring), **recommended**, **fine**. Ask the user to fix the UI-only items and confirm. Do not continue past blocking items.
