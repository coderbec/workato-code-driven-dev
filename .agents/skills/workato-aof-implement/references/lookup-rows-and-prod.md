# Writing lookup rows: dev, then prod (phases 5 and 6)

Lookup rows are **data, not code**: they are not part of a deploy, so they are written separately in each environment. Recipes are promoted to prod by the owner in the UI; this skill only writes prod **rows**.

## Dev (REST, `scripts/aof-rows.js`)

```
node scripts/aof-rows.js tables --dc <code>                      # find table names and ids
node scripts/aof-rows.js add --dc <code> --table "AOF | LT-001 | Global Error Code" --csv codes.csv --key "Error Code" --dry-run
node scripts/aof-rows.js add ... (without --dry-run)
node scripts/aof-rows.js list --dc <code> --table "AOF | LT-001 | Global Error Code"   # read back
```

- The token comes from an environment variable (default `WORKATO_CODE_DEV`); never print it or write it into a file. `--dc` must be the workspace's data centre.
- Column names are the table's **labels** (`Error Code`, `Needs Recovery?`, ...). Unknown columns in the file (such as `Notify` in the starter CSV) are dropped with a note.
- Existing rows with the same key are skipped, so a re-run is safe. Writes are paced at about one per second.
- **Always read the table back** and compare with the plan: row count, a blank cell check, and the receiver values.
- Rows to write: LT-001 (codes), LT-002 (routes, with the **dev/test** destinations, Notification Type values as found in phase 2), LT-004 (collation rows, only where the plan calls for them).
- To fix a wrong row, `delete --row <id>` then add again; to change one cell, `PUT /api/lookup_tables/<id>/rows/<row id>` with the full `data` object (all columns).

### LT-004 rows (collated handling)

Columns: Recipe ID, Recipe Identifier (a label shown in the report), Schedule Month, Day, Weekday, Hour, Minutes, Logic, Last Run Timestamp, Report Address. Logic is `Job error code` (alert per failed job using its own code), `Report` (one emailed summary to Report Address), or another text (override the code). Schedule cells accept `*`. **Hours are Pacific time.** Set Last Run Timestamp to a time just before now, or the first scan covers the recipe's whole history and floods the channel. Recipe IDs differ between dev and prod: look them up by **name** in each workspace. Report Address is only used by `Report` rows; leave it blank on the others.

## Prod

Prod rows use the **prod** destinations and prod recipe IDs. Confirm each value with the user first and read them back to the user.

1. Check the prod AOF project: the same tables, `aof_default` rows, and no row for your codes yet (read with the prod MCP `lookup_table_row_list`).
2. **Option A, REST with a prod token.** If the user has an API client for the prod workspace, put its token in another environment variable (for example `WORKATO_CODE_PROD`) and run the same script with `--token-env WORKATO_CODE_PROD --dc <code>`. Start with `--dry-run`.
3. **Option B, a temporary recipe** when REST is not available for prod. Build it in the prod AOF project's utilities folder (or the project's), through the prod recipe builder tools:
   - trigger: a manual or context test trigger; one `add_entry` (Lookup table) step per row, or an `add_batch_of_entries` step per table;
   - **set `lookup_table_id` first, then the column fields** (`parameters.col1`, ...); push; run it with `test_recipe`; **read the table back**; then delete the temporary recipe through the prod developer MCP (`delete_recipes_`; stop it first if needed).
   - **Batch trap:** a batch step's `entries` must be a static list of `{"parameters": {"col1": ..., "col2": ...}}` objects. A flat list or a JSON string runs without error and writes nothing (`count: 0`). Always check the count and read the table back.
   - Say what the temporary recipe is before creating it (it is a change in prod), and delete it afterwards.
4. Read all written tables back from prod and compare with the dev rows (destinations differ on purpose).
5. **Throttle properties** in prod are account properties: set them only if the user agrees (they apply to every project that uses AOF). Same for the collation cron: recipes are promoted by the owner.

## After the owner deploys in the UI (hand-off checklist)

Give the user this list, naming assets as they appear in the Workato UI:

1. Deploy the project (the wired recipes, the classifier function and the rules table) with the Workato deployment tool. If the AOF project itself was changed (cron, properties), deploy that separately.
2. **A deploy stops the recipes it updates.** Start them again, functions before the recipes that call them (classifier first), then confirm every recipe that was running before is running. I can do this with the prod developer MCP if you ask.
3. **The rules table arrives empty.** Load `<prefix>-error-classification-rules.csv` into the prod rules table (first match wins, so keep the order).
4. Re-test one alert end to end in prod with a clearly labelled synthetic event, after warning the channel.
5. Confirm LT-001/LT-002 rows in prod still match (read back).
