#!/usr/bin/env node
'use strict';
// Declare an MCP server's tools statically in a declarative agent's ai-plugin.json.
//
// Why: with no `mcp_tool_description`, Copilot must call the server's tools/list at run time,
// which needs a valid sign-in. When that discovery returns nothing the agent has NO tools:
// it never calls the server and never shows the app. Declaring the tools in the package removes
// the dependency. Always run this after `add action`.
//
// Usage:
//   node static-tools.js <ai-plugin.json> <tools.json> [--write]
//
// tools.json is an array of Workato tool descriptions:
//   [{ "name": "REC_My_Open_App", "description": "...", "app_uri": "ui://mcp-app-...",
//      "parameters_schema_json": "<the skill's parameters_schema_json, string or array>" }, ...]
// `app_uri` is only for the tool that opens the app (it becomes _meta.ui.resourceUri).
// Include EVERY tool the app calls from its own code, not just the one that opens it.
// Without --write the merged plugin is printed and the file is left alone.

const fs = require('node:fs');

const TYPE_MAP = { string: 'string', integer: 'integer', number: 'number', boolean: 'boolean', object: 'object', date_time: 'string', date: 'string' };

function fieldSchema(f) {
  const base = f.type === 'array'
    ? { type: 'array', items: { type: TYPE_MAP[f.of] || 'string' } }
    : { type: TYPE_MAP[f.type] || 'string' };
  const desc = f.hint || f.label;
  if (desc) base.description = desc;
  return base;
}

function toInputSchema(parametersSchema) {
  let fields = parametersSchema;
  if (typeof fields === 'string') fields = fields.trim() ? JSON.parse(fields) : [];
  fields = Array.isArray(fields) ? fields : [];
  const properties = {};
  const required = [];
  for (const f of fields) {
    if (!f || !f.name) continue;
    properties[f.name] = fieldSchema(f);
    if (f.optional === false) required.push(f.name);
  }
  const schema = { type: 'object', properties };
  if (required.length) schema.required = required;
  return schema;
}

function toTool(t) {
  if (!t || !t.name) throw new Error('Every tool needs a name.');
  const tool = { name: t.name, description: t.description || '', inputSchema: toInputSchema(t.parameters_schema_json) };
  if (t.app_uri) tool._meta = { ui: { resourceUri: t.app_uri }, 'ui/resourceUri': t.app_uri };
  return tool;
}

function applyStaticTools(plugin, toolDescriptions) {
  if (!Array.isArray(toolDescriptions) || toolDescriptions.length === 0) throw new Error('Give at least one tool.');
  const runtime = (plugin.runtimes || []).find((r) => r.type === 'RemoteMCPServer');
  if (!runtime) throw new Error('No RemoteMCPServer runtime in the plugin file.');
  const tools = toolDescriptions.map(toTool);
  const names = tools.map((t) => t.name);
  if (new Set(names).size !== names.length) throw new Error('Duplicate tool names.');
  plugin.functions = tools.map((t) => ({ name: t.name, description: t.description }));
  runtime.spec = Object.assign({}, runtime.spec, { mcp_tool_description: { tools } });
  runtime.run_for_functions = names;
  return plugin;
}

module.exports = { applyStaticTools, toInputSchema, toTool };

if (require.main === module) {
  const [pluginPath, toolsPath, flag] = process.argv.slice(2);
  if (!pluginPath || !toolsPath) {
    console.error('usage: node static-tools.js <ai-plugin.json> <tools.json> [--write]');
    process.exit(2);
  }
  const plugin = JSON.parse(fs.readFileSync(pluginPath, 'utf8'));
  const out = applyStaticTools(plugin, JSON.parse(fs.readFileSync(toolsPath, 'utf8')));
  const text = JSON.stringify(out, null, 2) + '\n';
  if (flag === '--write') {
    fs.writeFileSync(pluginPath, text);
    console.log(`Wrote ${out.functions.length} static tools to ${pluginPath}`);
  } else {
    process.stdout.write(text);
  }
}
