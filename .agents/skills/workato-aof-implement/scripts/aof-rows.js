#!/usr/bin/env node
'use strict';
/**
 * aof-rows.js: read and write lookup table rows through the Workato Developer API.
 * Used to register AOF error codes (LT-001), notification routes (LT-002) and collation rows (LT-004).
 * No dependencies; Node >= 18 (global fetch).
 *
 *   node aof-rows.js tables --dc au [--token-env VAR]
 *   node aof-rows.js list   --dc au --table "AOF | LT-001 | Global Error Code"
 *   node aof-rows.js add    --dc au --table <name or id> --csv rows.csv|--json rows.json --key "Error Code" [--dry-run]
 *   node aof-rows.js delete --dc au --table <name or id> --row <row id>
 *
 * The token is read from an environment variable (default WORKATO_CODE_DEV); it is never printed or written.
 * One token works in one workspace: for prod use a prod API client token, e.g. --token-env WORKATO_CODE_PROD.
 * Writes are paced (about one per second) to stay under the API rate limit.
 */
const fs = require('fs');
const path = require('path');

let urlsFor;
try { ({ urlsFor } = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'data-centers.js'))); } catch (_) { /* standalone */ }

function parseArgs(argv) {
  const pos = []; const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2); const n = argv[i + 1];
      if (n === undefined || n.startsWith('--')) opt[k] = true; else { opt[k] = n; i++; }
    } else pos.push(a);
  }
  return { pos, opt };
}

function parseCsv(text) {
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = ''; if (row.some((c) => c !== '')) rows.push(row); row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); if (row.some((c) => c !== '')) rows.push(row); }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), r[i] === undefined || r[i] === '' ? null : r[i]])));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function client(opt) {
  const tokenEnv = opt['token-env'] || 'WORKATO_CODE_DEV';
  const token = process.env[tokenEnv];
  if (!token) throw new Error(`Environment variable ${tokenEnv} is not set (it holds the API token for this workspace). Not printing or guessing it.`);
  const dc = opt.dc;
  if (!dc) throw new Error('--dc <us|eu|jp|sg|au|il|kr|uk|trial> is required (a token only works in its own data centre)');
  const base = urlsFor ? urlsFor(dc).apiEndpoint : `https://${dc === 'us' ? 'www' : 'app.' + dc}.workato.com`;
  return async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${p} -> HTTP ${res.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : {};
  };
}

async function allTables(api) {
  const out = [];
  for (let page = 1; page < 50; page++) {
    const r = await api('GET', `/api/lookup_tables?per_page=100&page=${page}`);
    const items = Array.isArray(r) ? r : r.items || [];
    out.push(...items);
    if (items.length < 100) break;
  }
  return out;
}

async function findTable(api, spec) {
  if (/^\d+$/.test(spec)) {
    const t = (await allTables(api)).find((x) => String(x.id) === spec);
    if (!t) throw new Error(`No lookup table with id ${spec}`);
    return t;
  }
  const hits = (await allTables(api)).filter((x) => x.name === spec);
  if (hits.length !== 1) throw new Error(`Expected exactly one lookup table named "${spec}", found ${hits.length}. Use the numeric id.`);
  return hits[0];
}

async function allRows(api, id) {
  const out = [];
  for (let page = 1; page < 200; page++) {
    const r = await api('GET', `/api/lookup_tables/${id}/rows?per_page=200&page=${page}`);
    const items = Array.isArray(r) ? r : r.items || [];
    out.push(...items);
    if (items.length < 200) break;
  }
  return out;
}

async function main() {
  const { pos, opt } = parseArgs(process.argv.slice(2));
  const cmd = pos[0];
  if (!['tables', 'list', 'add', 'delete'].includes(cmd)) {
    console.log('usage: aof-rows.js tables|list|add|delete --dc <code> [--table <name|id>] [--csv f|--json f] [--key "Col,Col"] [--row id] [--dry-run] [--token-env VAR]');
    process.exit(cmd ? 1 : 0);
  }
  const api = client(opt);
  if (cmd === 'tables') {
    for (const t of await allTables(api)) console.log(`${t.id}\t${t.name}`);
    return;
  }
  const t = await findTable(api, opt.table || '');
  const schema = typeof t.schema === 'string' ? JSON.parse(t.schema) : t.schema || [];
  const labels = schema.map((s) => s.label);
  if (cmd === 'list') {
    const rows = await allRows(api, t.id);
    console.log(`${t.name} (id ${t.id}): ${rows.length} rows`);
    for (const r of rows) console.log(`${r.id}\t${JSON.stringify(r.data)}`);
    return;
  }
  if (cmd === 'delete') {
    if (!opt.row) throw new Error('--row <row id> is required');
    await api('DELETE', `/api/lookup_tables/${t.id}/rows/${opt.row}`);
    console.log(`deleted row ${opt.row} from ${t.name}`);
    return;
  }
  // add
  const src = opt.csv ? parseCsv(fs.readFileSync(opt.csv, 'utf8')) : opt.json ? JSON.parse(fs.readFileSync(opt.json, 'utf8')) : null;
  if (!src) throw new Error('--csv <file> or --json <file> is required');
  const keyCols = String(opt.key || labels[0]).split(',').map((s) => s.trim());
  const existing = await allRows(api, t.id);
  const keyOf = (d) => keyCols.map((k) => String(d[k] ?? '')).join('||');
  const have = new Set(existing.map((r) => keyOf(r.data)));
  let added = 0; let skipped = 0; const noted = new Set();
  for (const row of src) {
    const unknown = Object.keys(row).filter((k) => !labels.includes(k));
    const data = Object.fromEntries(Object.entries(row).filter(([k]) => labels.includes(k)));
    for (const u of unknown) if (!noted.has(u)) { noted.add(u); console.log(`note: dropping column "${u}" (the table does not have it)`); }
    if (have.has(keyOf(data))) { skipped += 1; console.log(`skip (already there): ${keyOf(data)}`); continue; }
    if (opt['dry-run']) { console.log(`would add: ${JSON.stringify(data)}`); continue; }
    await api('POST', `/api/lookup_tables/${t.id}/rows`, { data });
    have.add(keyOf(data)); added += 1; await sleep(1100);
  }
  if (!opt['dry-run']) {
    const after = await allRows(api, t.id);
    console.log(`added ${added}, skipped ${skipped}. ${t.name} now has ${after.length} rows (was ${existing.length}). Read it back and compare before moving on.`);
  }
}

main().catch((e) => { console.error('ERROR: ' + e.message); process.exit(1); });
