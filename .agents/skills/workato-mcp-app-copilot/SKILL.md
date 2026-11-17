---
name: workato-mcp-app-copilot
description: Show a Workato MCP app (an interactive UI served by a Workato Enterprise MCP server) inside Microsoft 365 Copilot as a declarative agent. Use when the user runs /workato-mcp-app-copilot or asks to "show an MCP app in Copilot", "put the MCP app in Microsoft Copilot", "declarative agent for an MCP server", or "Agents Toolkit with Workato MCP". Asks whether to attach to an existing MCP app or make a new one, hydrates it with the wk CLI, makes the app self-contained for Copilot, creates a Copilot copy of the server on Workato ID authentication, asks which user group gets access (or makes a new one), then builds, provisions and tests the declarative agent with the Microsoft 365 Agents Toolkit CLI. Does not use the Power Platform CLI.
---

# Workato MCP app in Microsoft 365 Copilot

Triggered by the slash command **/workato-mcp-app-copilot** (or by asking for it). It takes an MCP app that already renders in Claude and makes it render in **Microsoft 365 Copilot** through a **declarative agent**.

Why a declarative agent: Microsoft documents MCP app widgets (`ui://` resources) for declarative agents. It does **not** document them for Copilot Studio agents, and a Microsoft Q&A thread reports Copilot Studio returning text only. Copilot Studio can still call the same tools; it just will not draw the screens. If the user says "Copilot Studio", explain this once and continue with the declarative agent unless they insist.

The Power Platform CLI (`pac`) is not needed. Tooling is the **Microsoft 365 Agents Toolkit CLI** (`@microsoft/m365agentstoolkit-cli`, run with `npx`), the **wk** CLI and the Workato MCP servers.

## Ground rules
- **Signpost.** Before each step print `Step N/9: <what and why>`; afterwards say PASS / FAIL / skipped.
- **Never break the original.** Do not edit a server that other clients use (Claude, token authentication). Make a **copy** for Copilot and leave the original alone. Say so when you propose the copy.
- **No secrets in chat or files.** The OAuth client is registered by the toolkit (dynamic client registration); the secret part lands in `env/.env.*.user`, which is gitignored. Never ask the user to paste a secret.
- **Ask before outward or hard-to-reverse actions**: creating a server, assigning a user group, provisioning in the tenant, deleting anything. Never delete without asking.
- **Never bypass the lint hook** (`--skip-hooks`). If `wk push` is blocked by lint errors in other recipes, fix them (for example `elsif` to nested if/else) or tell the user.
- **Never `wk push --force`** to get a file uploaded; change the file (see step 4) so it is uploaded as modified.
- **Public repo rule.** This skill lives in a public repo. Output of this skill (project files, env files with tenant and app IDs, server handles) belongs in the user's private workspace repo, never here.
- Commands that need a browser sign-in (Microsoft 365) must be run by the user: tell them to type `! <command>` in the prompt. Everything after the sign-in (including `provision`) you can run yourself: check `auth list` first and run it directly if the user is already signed in; do not make the user copy commands.
- **Diagnose before you change.** When the agent "does not work", first prove which side failed (step 8: did the call reach Workato, and does Copilot list any functions). Do not edit the app, the instructions or the backend until you know. Most failures are the agent having no tools or the user lacking access, not the app.
- **Declare the tools in the agent package.** Never ship an empty `functions` list with no `mcp_tool_description` (step 6). That alone caused a day of "not available right now" with a healthy server.
- **Every publish needs a higher `manifest.json` version.** Bump it before every `provision`, even for a one-line change.
- **Test where the user will test.** Use the share link and the agent's own chat, in a new chat each time. A chat started from the main Copilot box is not the agent.

## Step 1/9: Preflight
Check, and give the fix for each FAIL:
- **Node 22 or later** (`node -v`). The toolkit runs through `npx -y @microsoft/m365agentstoolkit-cli@<version>`; pin the version you use and say which.
- **wk CLI** and a Workato profile (`wk --help`, `wk auth ...`). If missing, run `/workato-setup` first.
- **Workato MCP servers connected** (Developer API MCP and AIRO MCP). If not, `/workato-setup` or `/mcp` reconnect.
- **Microsoft 365 sign-in** for the toolkit: the user runs `! npx @microsoft/m365agentstoolkit-cli auth login m365` (the provision step also prompts for it).
- **Tenant prerequisites** (ask the user to confirm, a tenant admin may be needed): Teams admin centre, Setup policies, "Upload custom apps" **On**; Copilot access for the testing users; developer mode in Copilot Chat (`-developer on`, needs a licensed Microsoft 365 Copilot user).
- **The testing user is in the server's identity-provider group** (step 5) *before* they first sign in to the agent. Ask now who will test and confirm each person, including the user running this skill.
- **The app's own validation and the backend agree.** If the app validates an input (for example a reference-number pattern), the code that generates it must produce the same format, and any test data you create must match it. Check before you create test rows.

## Step 2/9: Existing MCP app, or a new one?
Ask with AskUserQuestion: **"Attach to an existing MCP app, or make a new one?"**

**Existing.**
1. List MCP servers in the workspace (`get_mcp_mcp_servers`, or `mcp_server_get` for a known handle). Show name, handle, project, authentication method and `mcp_apps_count`. Ask which server and which app.
2. Make sure its project is hydrated: look for a `[[sync]]` entry in `Workspace Projects/.wk/wk.toml`. If missing, add one (`server_path`, `local_path` lowercase-hyphenated, `folder_id`, `project_id`) and run `wk pull --folder "<server path>"` from `Workspace Projects/`. Confirm the server's `*.mcp_server.json` and the app `*_mcp_app_*.bin` now exist locally.
3. Read the server JSON: authentication type, tools, the `apps` entry (`name`, `tool`, `content_digest`, `meta.csp`). Tell the user what you found, and that you will make a **copy** (step 4).

**New.** Ask for: server name, project/folder, description (this becomes the agent instructions, so write it as "when to call what, never state figures yourself"), which skills (tools) it exposes, which tool opens the app, and where the app HTML comes from (they supply it, or start from a Workato MCP app template). Create the server with the AIRO `mcp_server_create` tool, hydrate it with wk, then add the app entry and `.bin` as in step 4. Say plainly that from-scratch app creation is less tested than the copy route; check the result in the Workato UI.

## Step 3/9: Make the app self-contained
Copy the app HTML to a working folder and run:

```
node .agents/skills/workato-mcp-app-copilot/scripts/inline-ext-apps.js <app.html> <app.copilot.html>
```

It inlines the `@modelcontextprotocol/ext-apps` library, removes Google Fonts links and rewrites the import. It lists any remaining external URLs; ask the user about each (placeholders such as example links are fine). Then check the app by hand:
- Tool calls go through `app.callServerTool(...)`, not `fetch` to the server.
- External links use the host's `openLink` (`data-external` pattern), not bare `<a>` tags.
- Declarative agents ignore `frameDomains`, `baseUriDomains` and `permissions` in the CSP; they honour `connectDomains` and `resourceDomains`.
Remind the user to regression-test the original still works in Claude (it is untouched).

## Step 4/9: Create the Copilot copy of the server
Copy files in the hydrated project folder (names are examples; keep the `<server>_mcp_app_<slug>.bin` pattern):
1. `cp <server>.mcp_server.json <server>_copilot.mcp_server.json` and `cp <app>.copilot.html <server>_copilot_mcp_app_<slug>.bin`.
2. Edit the new server JSON: `name` "<name> (Copilot)", `auth_type` `workato_idp`, app `name` unique, `content_digest` = SHA-256 of the new `.bin`, and `meta.csp` = `{baseUriDomains: [], connectDomains: [], frameDomains: [], resourceDomains: [<widget host>]}`. Reuse the same tool references: the Copilot server shares the original skills, so no recipes are duplicated.
3. `wk push --folder "<server path>" --dry-run`; only the two new files should be listed. Then push.
4. Read the new server (`mcp_server_get`) and take its `mcp_url`. **The URL is different from the original's**, and the widget host depends on it:
   `node .agents/skills/workato-mcp-app-copilot/scripts/widget-host.js <mcp_url>` prints the host. Put it into `resourceDomains` in the server JSON.
5. A push of the server JSON alone fails with "Missing binary for MCP app": the `.bin` is only uploaded when it changed. Append a one-line HTML comment to the `.bin`, recompute `content_digest`, dry-run (expect both files `updated`), push. Do not use `--force`.
6. Re-pull and confirm `auth_type` and the CSP are as intended.

## Step 5/9: Who gets access? (user group)
`workato_idp` only lets signed-in users through if the server has an assigned **user group**. A server with none can send users round a sign-in loop.
1. List groups (`get_mcp_user_groups`) with member counts.
2. Ask with AskUserQuestion: **use an existing group, or make a new one?** Recommend the smallest group that contains the people who will test. You cannot read group membership through the API, so say so, and ask whether the user is in the chosen group.
3. Existing: confirm, then `post_mcp_mcp_servers_assign_user_groups` with the chosen group ID. The group must come from `get_mcp_user_groups`; those are **identity-provider (Workato ID) groups**.
   New: **do not use `post_user_groups`**. That creates a workspace *collaborator* group, which the server rejects (`idp_user_group_ids is invalid`) and which never appears in `get_mcp_user_groups`. No API was found to create an identity-provider group, so tell the user to create it in the Workato ID / identity provider admin settings and add the members there (look up each person with `get_members` so no email is guessed), then re-run `get_mcp_user_groups` until it appears and assign it. Until it exists, say so and leave the current access as it is.
4. Read the server back and confirm `idp_user_group_ids`. State clearly who now has access. When replacing a group, assign the new one first and only then `post_mcp_mcp_servers_remove_user_groups` the old one, so the server is never left without access.
5. **Group membership is read when the token is issued.** Sign-in succeeds even for someone outside the group, and the tool call is then refused, so the sign-in screen proves nothing about access. Anyone added to the group after they first signed in must **sign out of the agent and sign in again** before it works (a token issued earlier does not gain the group). Tell the user this whenever you add someone.

## Step 6/9: Build the declarative agent
Work in a new folder in the user's workspace repo (ask where). Scaffold and attach the server with the toolkit, non-interactively:

```
npx -y @microsoft/m365agentstoolkit-cli@<version> new -c declarative-agent -n <agent-name> -f <parent-folder> -i false --telemetry false
cd <parent-folder>/<agent-name>
npx -y @microsoft/m365agentstoolkit-cli@<version> add action --api-plugin-type mcp \
  --mcp-da-server-url <mcp_url>/mcp --mcp-da-auth-type oauth-dynamic -i false --telemetry false
```

This writes `appPackage/ai-plugin.json` (a `RemoteMCPServer` runtime with **dynamic** tool discovery, `"functions": []`) and a `dcr/register` step in `m365agents.yml` that registers an OAuth client with Workato ID at provision time.

**Then declare the tools statically. This is required, not optional.** With dynamic discovery Copilot must call the server's `tools/list` at run time, which needs a valid sign-in; when that returns nothing the agent has no functions, never calls the server, and the model says something like "not available right now" or draws its own fake widgets. Developer mode shows it as `matchedFunctionCandidates: []`. Do this:
1. List the server's tools (`get_mcp_mcp_servers_tools`) and read each skill's `parameters_schema_json` from the hydrated recipe (`*.recipe.json`, trigger `input`).
2. Write a `tools.json` in a scratch folder: one entry per tool with `name`, `description`, `parameters_schema_json`, and `app_uri` (the `ui://...` URI from the server's `apps` entry) on the tool that opens the app. **Include every tool the app calls from its own code**, not just the one that opens it (otherwise the app's `callServerTool` has nothing to call).
3. `node .agents/skills/workato-mcp-app-copilot/scripts/static-tools.js appPackage/ai-plugin.json tools.json` to preview, then add `--write`. It fills `functions`, `runtimes[0].spec.mcp_tool_description.tools` and `run_for_functions`.
4. Whenever tools are added, removed or change their inputs on the server, re-run it and bump the version (step 7).

Then edit, using `references/agent-templates.md`:
- `appPackage/declarativeAgent.json`: name, description, `instructions` file.
- `appPackage/instruction.txt`: derive from the server description (which tool to call when; never state figures itself). Remove the scaffold's boilerplate. **Keep it short and never list the app's questions, options, fields or choices in it**: giving the model that material lets it draw its own picker. State that the app is the only screen, forbid building forms, dropdowns or lists, and forbid writing `<previous_app_block_reference>`. Keep the catalogue in the app, not the instructions. A fixed fallback line ("not available right now") is fine for users, but it hides the real cause, so never use it as evidence; diagnose with step 8.
- `appPackage/manifest.json`: developer name and URLs, short and full names and descriptions.
- `env/.env.dev`: `MCP_SERVER_URL=<mcp_url>` (the `dcr/register` step in `m365agents.yml` should read `${{MCP_SERVER_URL}}/mcp`; the add-action command writes the literal URL, replace it). `MCP_DA_AUTH_ID` is written by provision.
Check the package builds offline with placeholder values: `... package --env dev -i false` (set `TEAMS_APP_ID` and `MCP_DA_AUTH_ID` to dummies on the command line; delete `appPackage/build` afterwards).

## Step 7/9: Provision (and every later republish)
From the agent folder run it yourself once the user is signed in (`... auth list`; if not, the user runs `! npx @microsoft/m365agentstoolkit-cli auth login m365`):

```
npx --yes @microsoft/m365agentstoolkit-cli provision --env dev --interactive false
```

Use `--env dev` exactly: a stray character (`dev.`) fails with `MissingEnvironmentVariablesError… MCP_SERVER_URL`, creates a stray env file and a stray Teams app that you must then ask the user to delete. `atk` is usually not installed globally; use `npx`. Provision creates the Teams app, registers the OAuth client, validates the package and publishes the agent at the chosen scope. Read the output for `M365_TITLE_ID` and `SHARE_LINK` (`https://m365.cloud.microsoft/chat/?titleId=<title id>`). If it fails, read the error and fix the file named; re-running is safe.

Rules for every re-run:
- **Bump `appPackage/manifest.json` `version` first**, every time (otherwise: "New title must have a higher version than the existing title").
- If `MCP_DA_AUTH_ID` already has a value, provision **skips** creating the sign-in registration. To force a fresh registration (after a sign-out left the connection dead, or the registration is suspect), back up `env/.env.dev`, blank `MCP_DA_AUTH_ID=`, bump the version, run provision.
- A new version can take a few minutes to appear in Copilot. Tell the user to wait about 3 minutes, then open the share link in a new tab.

## Step 8/9: Test and troubleshoot
Open the **share link** (not the main Copilot box), confirm the message box says "Message <agent name>", start a **new chat**, ask it to open the app. Check, in order:
1. **The widget renders** (screens, not just text).
2. **A button that calls a server tool works** (this proves `callServerTool` through Copilot, the least documented part).
3. **A write works** (and tell the user it wrote a real row if the tools write data). Create test data in the exact format the app validates (step 1).
4. If the work is done by a scheduled recipe (a batch or queue), tell the user the real delay up front (window plus the schedule interval) so "queued" is not mistaken for broken, and check the runner's job to confirm.

**If anything fails, diagnose in this order before changing any file:**
1. **Did the call reach Workato?** Read the open-app recipe's job list (`get_recipes_jobs`, or `last_job_started_at` from `get_recipes_`). A new job at the time of the message means Copilot and sign-in are fine. No new job means it never arrived.
2. **If it never arrived, ask Copilot why.** In the agent's chat send `-developer on`, send the message, and read the debug JSON the user pastes. Empty `matchedFunctionCandidates` / `functionsSelectedForInvocation` = the agent has no tools (declare them statically, step 6). A listed function with an error = auth or access.
3. **Is the user in the server's identity-provider group, and did they sign in again after being added?** (step 5.5)
4. **Is this the agent's own chat**, new, from the share link? The main Copilot box searches old chats and repeats earlier failures.
5. Only then look at the app and the backend. You cannot inspect the user's browser; do not offer to. Ask for the debug JSON or a Network-tab screenshot instead.

| Symptom | Likely cause and fix |
|---|---|
| Agent says "not available right now", no sign-in prompt, no job in Workato | No tools on the agent (static tools, step 6), or the connection is dead after a sign-out: blank `MCP_DA_AUTH_ID`, bump version, re-provision (step 7). |
| Agent draws its own dropdown or form, or prints `<previous_app_block_reference>` | The model has no tool to call, made worse by listing options in `instruction.txt` (step 6). Fix the tools; shorten the instructions. |
| Sign-in works, then the tool is refused | User not in the identity-provider group, or they signed in before being added: add them, sign out and in again (step 5.5). |
| Chat quotes earlier failures, mentions "Sources" | It is the main Copilot, not the agent. Use the share link. |
| App rejects a value the backend generated | Validation and generator disagree, or test data was typed by hand. Make them match (step 1). |
| Sign-in popup stuck on a blank "Working..." page, SAML requests cycling | Server has no user group, or the user is not in it (step 5). Also try Chrome or Edge, allow popups and third-party cookies, sign in to Microsoft first. |
| Text only, no screens | Copilot Studio agent, or the tool does not return a `ui://` resource, or the resource is not `text/html;profile=mcp-app`. |
| Widget blank | The widget host in `resourceDomains` was computed for the wrong server URL (step 4.4), or the page loads an external script. |
| 403 from a downstream API | The downstream connection lacks permissions; fix on that system's side, not in Copilot. |
| `Missing binary for MCP app` on push | `.bin` unchanged (step 4.5). |
| Provision: `MissingEnvironmentVariablesError` | A `${{VAR}}` in a manifest has no value in `env/.env.dev`, or the command had a stray character (`--env dev.`). |
| Provision: "New title must have a higher version" | Bump `manifest.json` `version` (step 7). |
| Provision says "Skip creating DCR configuration" but you wanted a new sign-in registration | `MCP_DA_AUTH_ID` is already set; blank it first (step 7). |

## Changing an agent that already works
1. App changed: update the `.bin` **and** `content_digest` of the Copilot server copy, and of the original server if it should stay in step (the two copies drift otherwise); `wk push` the scoped folder (dry run first).
2. Tools changed on the server: re-run `scripts/static-tools.js` (step 6).
3. Bump `manifest.json` `version`, run provision (step 7), wait ~3 minutes, test from the share link in a new chat, confirm a job appeared (step 8).

## Step 9/9: Record and commit
Summarise what was created (server copy, group, agent, share link) and what is manual. Write a short note in the user's project folder with the agent location, the server handle, the group and the lessons; if the agent had problems, record what the cause turned out to be and the order you diagnosed in, so the next person does not repeat it. `env/.env.dev` holds the tenant ID and app IDs: commit it only to the **private** workspace repo. Confirm which repo before committing, and never commit anything from the workspace to the public `workato-code-driven-dev` repo.

## Notes
- Authentication end state is usually Microsoft Entra SSO. This skill uses Workato ID first because it needs no Entra app registration; switching later means a different `auth` block in `ai-plugin.json` and an Entra app, with the server's `required_oauth_scopes` and the Entra redirect `https://teams.microsoft.com/api/platform/v1.0/oAuthConsentRedirect`.
- Dynamic client registration is available when the server's Workato ID metadata (`<mcp_url>/.well-known/oauth-protected-resource`, then the authorization server's `.well-known/oauth-authorization-server`) lists a `registration_endpoint`. Check it before step 6.
- The toolkit CLI is evolving; run `<command> --help` if a flag fails and adapt.
- Plugin schema v2.4: `mcp_tool_description` present = static tool definitions; absent = the runtime must discover tools with `tools/list` (the fragile path, see step 6).
- Sources: Microsoft Learn "MCP Apps in declarative agents", "Build MCP plugins", "Plugin authentication", "Dynamic tool discovery"; the `@modelcontextprotocol/ext-apps` package.
