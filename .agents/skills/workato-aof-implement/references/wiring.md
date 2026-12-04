# Wiring recipes (phase 5)

`scripts/aof-wire.js` does the mechanical edit on the hydrated recipe JSON. This file explains what it builds, how to choose a pattern per recipe, and the traps. Run the script from anywhere; paths below are relative to the skill folder.

## What a wired catch looks like

```
try
  [the recipe's original steps]
  catch (the recipe's failure handler)
    declare final_code  = <default code for this recipe>
    declare skip_publish = false
    try                                  <- the classifier can never block the alert
      call "[XXX] LF | 002 Classify error"(message, adapter, default_code)
      final_code   = result.code
      skip_publish = result.ignore
      catch (empty: the default code stands if the classifier is unavailable)
    if skip_publish != true
      publish to AOF topic (errorCode = final_code, message, stack trace, custom fields)
      stop with error                     <- so the job shows as Failed
```

The publish carries: identifier (what the alert calls the record), transaction type and description, job ID, recipe ID, recipe path, `trigger_async`, parent job ID, error message, a stack trace built from the catch's adapter, action, line and type, and optional custom fields (key/value lines printed at the end of the alert; use them for the record number, user, or request ID).

`trigger_async` and `parentJobID`: callable function called synchronously = `false` and `calling_job_id`; top-level recipe (schedule, webhook, app event) = `true` and `job_id`; a function called **async** (`call_recipe_async`) publishes from inside itself with `--async true`, because its caller never sees the result.

## Choosing the pattern per recipe

Run `node scripts/aof-wire.js inspect <recipe.json>` first. It lists the trigger, every try/catch, which catches already publish, error stops, async calls, disabled steps, and providers missing from `config`.

| Situation | Command | Notes |
|---|---|---|
| No try/catch at all | `wire <file> --mode wrap --prefix XXX --code XXX-AREA-001` | Wraps the whole body. Best for schedules and simple functions |
| Has catches that only log or swallow | `wire <file> --mode catches --code A,B` | Adds a publish to each catch that has none (codes in catch order). Check each catch's existing behaviour: a catch that returns a friendly result to the caller must keep returning it |
| Already publishes `aof_default` | `wire <file> --mode classify --code <default>` | Adds the classifier and replaces the fixed code |
| Recipe must return a result to a caller (genie, API endpoint, portal page) | add `--no-stop` | The script leaves out the stop; add the return step by hand inside the catch, after the publish. A genie or page should still get a friendly message that quotes the job ID |
| Loop over many records | wire the **per-item** catch with a low-severity code, and publish **one summary** after the loop if a failure counter is above zero | Never alert per item without throttling. Declare counter variables before the loop |
| Function called by another function that already catches | usually leave it alone | One failure, one alert: if the caller's catch classifies and publishes, a second publish in the callee alerts twice |
| Single step that fails before the recipe runs (input validation of a portal or app trigger) | do not wire | A try cannot see it; collated handling (LT-004) can |
| Utilities and diagnostics | leave stopped, or add a collated `Report` row | Tier 0: no real-time wiring |

Options you will use most: `--identifier trigger:parameters.record_id` (or `text:...`, default the job ID), `--custom key=trigger:path` (repeatable), `--tx-type`, `--tx-desc`, `--topic-from <an already wired recipe>` (copies the topic reference; or run `find-topic <folder>` to see it), `--functions-folder "<folder name>"` (where the classifier lives in this project).

## Procedure for every batch

1. `wk pull --profile <profile> --folder "<project>"` first, so the local copy is current.
2. `node scripts/aof-wire.js roundtrip <files>`: every file must round-trip byte for byte, or the diff will carry unrelated changes.
3. Edit with the script (smallest blast radius first: functions called by one recipe, then schedules, then portal- or user-facing recipes last).
4. `wk lint <file>`: **0 errors**. Warnings such as `EIS_MIRRORS_INPUT` and `UUID_DESCRIPTIVE` appear on wired recipes and are harmless; compare the count with the file before your edit if unsure.
5. `wk push --dry-run --profile <profile> --folder "<project>"`: the list must be exactly the batch. Never `--force`. If the pre-push lint hook fails on an old error that is not yours, compare lint output before and after, then use `--skip-hooks`, and tell the user.
6. `wk push`, then **check every recipe that was running is still running** (`recipe_list`). A push stops a recipe whose config is invalid, with no error from `wk`. Restart with `put_recipes_start`, functions before their callers. If one will not start, the start call returns the validation error: read it.
7. Spot-check one recipe in the builder (`recipe_builder_pull`/`show`) for data pill errors.
8. Add a line to the progress log.

## Traps found in earlier rollouts

- **Config must list every connector the recipe uses** (`workato_pub_sub`, `workato_variable`, `workato_recipe_function`). The script adds them; if you edit by hand, add them or Workato stops the recipe on push and refuses to test it.
- **A `stop` with error inside a `try` is caught by that try's catch.** A "not found" stop raised on a business outcome becomes an alert with the catch's code. Fix it with a classifier rule (for example pattern `not found` to the log-only input code), not a recipe change.
- **Cloned variable steps need their full schemas**, or the builder flags `value` as missing. The script includes them.
- **List-append formulas:** `.empty?` inside a ternary is rejected as `expression is unsafe` and the push stops the recipe silently. Use `(old + ", " + item).sub(/\A, /, "")` to append to a comma list.
- **Behaviour changes to flag, not hide:** after a catch returns an error to a caller, many recipes used to fall through to later success steps. A wrapped recipe now ends. Say so when it applies, and leave behaviour changes that need the owner's review (reordering a truncate, changing a return) as findings in the log.
- **A retry in a new try/catch repeats side effects.** The script sets `max_retry_count` 0; leave retry to AOF recovery (LT-001) and only for idempotent work.
- **Do not add collated `Job error code` rows (LT-004) for a recipe that already publishes real-time**: every failure would alert twice. Use a `Report` row (a periodic summary) for those.
- **Do not run recipes with real side effects as tests** (they send, delete, file, or write). Their first real failure will show them working; say that in the log.
