# The classifier function and rules table (phase 5, step B)

A recipe knows only its own default code. A small function, `[XXX] LF | 002 Classify error`, refines it from the actual error message and the failing step's adapter, using a **table-driven rule list**, so classification changes by editing a table row, with no recipe change.

## Behaviour

- Input: `message` (the caught error text), `adapter` (the failing step's connector), `default_code`.
- Output: `code` and `ignore` (`true` or `false`).
- Loops the rules table **in table order, first match wins**. Message rules should come before adapter rules, so a specific message beats a generic adapter default. If nothing matches, the caller's default code is returned.
- A blank Code keeps the caller's default; `Ignore = true` means do not publish and do not fail the job (a benign error).
- Patterns are lower case and matched as "contains" against the lower-cased message or adapter.

Rules table columns: `Match field` (`message` or `adapter`), `Pattern`, `Code`, `Ignore`, `Note`.

## Create it

1. `node scripts/aof-wire.js classifier --dir "<Workspace Projects>/<hydrated project folder>" --prefix XXX --functions-folder "<the project's functions folder name>"` writes the function and the empty rules table from the templates.
2. `wk push --dry-run`: exactly those two files. Push. Start the classifier recipe. If the push stopped it or refuses to start, read the start error.
3. Check that the project's folder layout matches `--functions-folder`; the recipe path in each wired recipe's `call_recipe` step is built from it.
4. Load the rules. Start from `templates/starter-rules.csv` (replace `{{PREFIX}}`), add the project-specific rules found in discovery, and load with `node scripts/aof-rows.js add --dc <code> --table "[XXX] LT | 001 Error classification rules" --csv <file> --key "Match field,Pattern"`. If the table is not visible yet through the API, wait a minute or read it again; the recipe builder's table list can be stale.
5. Test with the Developer API test tools or the recipe test run: send a known message and check the code, an unknown message (returns the default), and an ignored one.

## Rule design

- Put **specific** message rules first (a malformed-query error code, a named adapter error), then generic ones (`timed out`, `forbidden`), then adapter rules.
- Typical rules: 401/403 text to the auth code; timeouts, 429, 502/503/504 text to the transient API code; the query-rejected text of the connected system to the rejected-request code; a benign known error to `Ignore = true`; a data table adapter (`workato_db_table`) to the data code; "not found" outcomes raised by the recipe's own stops to the log-only input code.
- Do **not** add a broad adapter rule for the system whose calls different recipes classify differently (for example read versus write); it would override each recipe's own default.
- **Order matters; re-creating rows changes order.** If a message rule must beat an adapter rule that already exists, delete the adapter rules and add them again after.
- Keep a copy of the rules as `<prefix>-error-classification-rules.csv` beside the project's AOF docs: **a lookup table created in dev arrives empty in prod**, so after the owner deploys it, load this file into the prod table. Do not re-import into a populated table.
