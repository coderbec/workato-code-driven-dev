# Declarative agent templates (placeholders only)

Replace every `<...>`. These match what the Agents Toolkit CLI generated when this skill was written (declarative agent schema v1.9, plugin schema v2.4, Teams manifest 1.30, `m365agents.yml` v1.13). Run the CLI first and edit what it generates; use these to check the result.

## appPackage/declarativeAgent.json
```json
{
  "$schema": "https://developer.microsoft.com/json-schemas/copilot/declarative-agent/v1.9/schema.json",
  "version": "v1.9",
  "name": "<Agent display name>${{APP_NAME_SUFFIX}}",
  "description": "<One sentence: what the agent does>",
  "instructions": "$[file('instruction.txt')]",
  "actions": [{ "id": "<action id>", "file": "ai-plugin.json" }]
}
```

## appPackage/ai-plugin.json (Workato ID, STATIC tools: the required form)
The toolkit generates `"functions": []` with no `mcp_tool_description` (dynamic discovery). Do not ship that: Copilot has to call `tools/list` with a valid sign-in, and when that returns nothing the agent has no tools. Run `scripts/static-tools.js` to produce this shape:
```json
{
  "$schema": "https://developer.microsoft.com/json-schemas/copilot/plugin/v2.4/schema.json",
  "schema_version": "v2.4",
  "name_for_human": "<Plugin name>",
  "namespace": "<lowercase namespace>",
  "description_for_human": "<One line>",
  "description_for_model": "<Copy of the MCP server description: when to call what, never state figures yourself>",
  "functions": [
    { "name": "<Open_App_Tool>", "description": "<...>" },
    { "name": "<Other_Tool_The_App_Calls>", "description": "<...>" }
  ],
  "runtimes": [
    {
      "type": "RemoteMCPServer",
      "auth": { "type": "OAuthPluginVault", "reference_id": "${{MCP_DA_AUTH_ID}}" },
      "spec": {
        "url": "${{MCP_SERVER_URL}}/mcp",
        "mcp_tool_description": {
          "tools": [
            {
              "name": "<Open_App_Tool>",
              "description": "<...>",
              "inputSchema": { "type": "object", "properties": {} },
              "_meta": { "ui": { "resourceUri": "<ui://...>" }, "ui/resourceUri": "<ui://...>" }
            },
            {
              "name": "<Other_Tool_The_App_Calls>",
              "description": "<...>",
              "inputSchema": { "type": "object", "properties": { "<param>": { "type": "string" } } }
            }
          ]
        }
      },
      "run_for_functions": ["<Open_App_Tool>", "<Other_Tool_The_App_Calls>"]
    }
  ]
}
```
List every tool the app calls from its own code as well as the one that opens it. Entra SSO uses the same shape with the Entra auth configuration's ID as `reference_id`. `"auth": { "type": "None" }` is for development only. Developer mode (`-developer on`) should then list these functions in `matchedFunctionCandidates`.

## appPackage/instruction.txt
```
You help <audience> <do the job>.

- When the user wants <X>, call <open-app tool>. The app it shows runs the request, so do not narrate its steps.
- When the user gives <reference> and asks about it, call <status tool>.
- Never calculate, estimate or state figures yourself. They come only from the tool's governed output.
- This build covers <scope>. For anything else, say it is not available yet.
- The app is the only screen. Never build your own forms, dropdowns, lists, buttons or widgets, and never write <previous_app_block_reference>.
```
Do **not** list the app's questions, options, fields or choices here (the model will draw its own picker from them); that belongs in the app. Keep the file short.

## appPackage/manifest.json (fields to set)
`developer.name`, `websiteUrl`, `privacyUrl`, `termsOfUseUrl` (https, same domain family); `name.short` / `name.full`; `description.short` (80 chars max) / `description.full`; keep `copilotAgents.declarativeAgents[0].file` = `declarativeAgent.json`; `validDomains: []`.

## m365agents.yml: registration step (added by `add action ... oauth-dynamic`)
```yaml
  - uses: dcr/register
    with:
      name: <short name, lowercase>
      appId: ${{TEAMS_APP_ID}}
      applicableToApps: AnyApp
      targetAudience: HomeTenant
      mcpResourceUrl: ${{MCP_SERVER_URL}}/mcp
      targetUrlsShouldStartWith:
        - ${{MCP_SERVER_URL}}/mcp
    writeToEnvironmentFile:
      configurationId: MCP_DA_AUTH_ID
```
It sits right after `teamsApp/create` in the `provision` stage. The file header should read `version: v1.13`.

## env/.env.dev
```
MCP_SERVER_URL=<https://NNNN.apim.mcp.<dc>.workato.com>
MCP_DA_AUTH_ID=          # written by provision
```
Provision also writes `TEAMS_APP_ID`, `TEAMS_APP_TENANT_ID`, `M365_TITLE_ID`, `M365_APP_ID`, `SHARE_LINK`. The secret part goes to `env/.env.dev.user` (gitignored).

## MCP server JSON for the Copilot copy (changed fields)
```json
{
  "name": "<name> (Copilot)",
  "auth_type": "workato_idp",
  "apps": [{
    "name": "<app name, unique>",
    "content_digest": "<sha256 of the .bin>",
    "tool": "<same tool reference as the original>",
    "meta": { "csp": {
      "baseUriDomains": [], "connectDomains": [], "frameDomains": [],
      "resourceDomains": ["<widget host from scripts/widget-host.js>"]
    } }
  }]
}
```
Everything else (tools, references) stays as in the original so the copy shares its skills.
