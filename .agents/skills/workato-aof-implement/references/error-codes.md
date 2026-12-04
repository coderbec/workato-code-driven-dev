# Designing the error codes (phase 4)

## Principles

- **One code per remedy, not per recipe.** Two failures belong in one code if the same person would do the same thing. A 401 from one system is one code everywhere.
- **Convention:** `PREFIX-AREA-NNN`. `PREFIX` is the 2 to 5 letter project prefix (the `XXX` in `[XXX] REC | ...`). `AREA` is a short family such as `AUTH`, `API`, `DATA`, `INPUT`, `OPS`, or a system name. `NNN` is a number. Never reuse a code, even a retired one. `aof_default` is the reserved catch-all, exactly that string.
- **A published code must exist in LT-001** or the Master Orchestrator stops with "Could not find error code in error code lookup table". Register codes **before** wiring recipes.
- **Fewer is better.** Start from `templates/starter-codes.csv` (AUTH, API transient, API rejected, DATA, INPUT, OPS) and add project-specific codes only where the remedy genuinely differs (for example "the portal task was not moved" versus "the record update failed"). 6 to 15 codes is typical.
- **Severity is a project convention.** No AOF recipe branches on it; it shows in the alert and the log. Rule used: lost work or a failure that will repeat raises it; transient or user-fixable lowers it. Critical = authentication, permission, data corruption risk. Say this to the user so nobody expects severity to change routing.
- **Recovery (auto rerun) is off by default.** A rerun happens only if `Needs Recovery?` is `Yes` **and** the recipe published `trigger_async = true`, and a rerun repeats side effects. Turn it on only for idempotent, transient failures; then set Recovery Delay (minutes) and Max Number of Recoveries (2 to 5). Business-logic failures get `No`, `0`, `0`.
- **Log-only codes** (`LOGS`) are for user mistakes (record not found, invalid input): they are kept in the log without alerting anyone.

## Discover from real failures

Before proposing codes, read the job history of every recipe in the project (`job_list` with failed status, or `get_recipes_jobs`) and group by recipe, failing step, and error class. Note the real messages: they become classifier rules. Classes to look for: HTTP 401/403 (auth), 400 (rejected request), 404 (not found, often input), 408/timeouts and `No activity within 180 seconds`, 429, 5xx, lookup table or data table errors, formula errors, and errors raised by a `stop` step. Flag low-confidence groups for the user rather than guessing. Recipes with no failures still get the default code for their area.

## Walk the user through each code

Present the proposed list as a table (code, failure it covers, recipes, severity, recovery), then ask **for each code**:

1. **Where should the alert go?** Offer only the notification types `scripts/aof-channels.js` found implemented (any one, several, or log only). If the install has no log-only type, say so and explain that an unrouted code simply is not sent.
2. Is the **severity** right?
3. **Recovery** yes or no (default no).

Ask in small batches (the questions tool takes up to four at a time), and recap the final table for confirmation before writing anything. Record the answers in the project's AOF plan document.

## Rows to write

- **LT-001** one row per code: Error Code, Description (write it for the person reading the alert), Severity, Needs Recovery?, Recovery Delay, Data Flow (the system involved), Max Number of Recoveries. Plus `aof_default` if missing.
- **LT-002** one row per code per destination: Error Code, Notification Type (exactly a value Error Notification branches on, as found in phase 2), Receiver (in the format that branch needs), Project (the project name, or blank for code-based routing). Several destinations mean several rows. If the table has extra columns in this install, fill them as the recipe expects.
- Dev rows use the **dev/test** destinations; prod rows use the **prod** destinations. Never put a dev channel ID in prod rows.
