const test = require('node:test');
const assert = require('node:assert');
const { widgetHost } = require('./widget-host.js');

test('widget host is the first 32 hex chars of sha256 of the bare host', () => {
  const a = widgetHost('https://example.apim.mcp.au.workato.com/mcp');
  const b = widgetHost('example.apim.mcp.au.workato.com');
  assert.strictEqual(a.hash.length, 32);
  assert.strictEqual(a.hash, b.hash);
  assert.strictEqual(a.widgetHost, `https://${a.hash}.widget-renderer.usercontent.microsoft`);
});

test('host case and path are ignored', () => {
  assert.strictEqual(widgetHost('HTTPS://Example.COM/x/y').hash, widgetHost('example.com').hash);
});

test('empty input throws', () => {
  assert.throws(() => widgetHost(''));
});

const { applyStaticTools, toInputSchema } = require('./static-tools.js');

test('workato parameter schema becomes a JSON schema', () => {
  const s = toInputSchema(JSON.stringify([
    { name: 'period', type: 'string', label: 'Period', optional: true },
    { name: 'tags', type: 'array', of: 'string', optional: true },
    { name: 'id', type: 'string', label: 'Id', optional: false, hint: 'The id' },
  ]));
  assert.deepStrictEqual(s.properties.tags, { type: 'array', items: { type: 'string' } });
  assert.strictEqual(s.properties.id.description, 'The id');
  assert.deepStrictEqual(s.required, ['id']);
  assert.deepStrictEqual(toInputSchema(''), { type: 'object', properties: {} });
});

test('static tools are written to functions, spec and run_for_functions', () => {
  const plugin = { functions: [], runtimes: [{ type: 'RemoteMCPServer', spec: { url: 'https://x/mcp' }, run_for_functions: ['*'] }] };
  applyStaticTools(plugin, [
    { name: 'Open_App', description: 'Opens the app', app_uri: 'ui://app-1' },
    { name: 'Do_Thing', description: 'Does it', parameters_schema_json: '[]' },
  ]);
  const r = plugin.runtimes[0];
  assert.deepStrictEqual(plugin.functions.map((f) => f.name), ['Open_App', 'Do_Thing']);
  assert.deepStrictEqual(r.run_for_functions, ['Open_App', 'Do_Thing']);
  assert.strictEqual(r.spec.url, 'https://x/mcp');
  assert.strictEqual(r.spec.mcp_tool_description.tools[0]._meta.ui.resourceUri, 'ui://app-1');
  assert.strictEqual(r.spec.mcp_tool_description.tools[1]._meta, undefined);
});

test('static tools refuse bad input', () => {
  const plugin = { runtimes: [{ type: 'RemoteMCPServer', spec: {} }] };
  assert.throws(() => applyStaticTools(plugin, []));
  assert.throws(() => applyStaticTools(plugin, [{ name: 'a' }, { name: 'a' }]));
  assert.throws(() => applyStaticTools({ runtimes: [] }, [{ name: 'a' }]));
});
