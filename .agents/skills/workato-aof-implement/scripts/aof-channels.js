#!/usr/bin/env node
'use strict';
/**
 * aof-channels.js: read the hydrated AOF project and report which notification options THIS install offers.
 * AOF is configured differently per customer (channels added, removed, or stubbed), so nothing is assumed.
 *
 *   node aof-channels.js <hydrated AOF project folder>
 *   node aof-channels.js <folder> --json
 *
 * Reports: each notification type the Error Notification recipe branches on (the LT-002 "Notification Type" values),
 * what each branch really does (connector and action), how the Receiver is used, stubs and hard-coded values,
 * the LT-002 columns, routing model (project or code), and the Accl.AOF.* property names found.
 * Read only; changes nothing.
 */
const fs = require('fs');
const path = require('path');

function* walk(steps) {
  for (const s of steps || []) { yield s; if (s.block) yield* walk(s.block); }
}

function findFiles(dir, re, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!e.name.startsWith('.') && e.name !== 'node_modules') findFiles(p, re, out); } else if (re.test(e.name)) out.push(p);
  }
  return out;
}

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const asText = (v) => JSON.stringify(v || {});
const usesReceiver = (v) => /notification\\?","\s*\\?"?receiver|"receiver"/.test(asText(v).replace(/\\"/g, '"'));
const mentionsType = (v) => /notification[\\"]*,[\\"]*type/.test(asText(v).replace(/\\"/g, '"')) || /"type"\]/.test(asText(v));

function analyse(dir) {
  const rec = findFiles(dir, /error_notification.*\.recipe\.json$/i)[0];
  const res = { project: dir, errorNotification: null, types: [], notes: [], lt002Columns: [], routing: {}, properties: [] };
  if (!rec) {
    res.notes.push('No "Error Notification" recipe found in this folder: this is not a complete AOF install (or the wrong folder).');
    return res;
  }
  const d = readJson(rec);
  res.errorNotification = { file: path.relative(dir, rec), name: d.name, connectors: d.config.map((c) => c.provider) };
  // Every `if` whose condition tests the notification type against a literal is one notification option.
  for (const s of walk(d.code.block)) {
    if (s.keyword !== 'if' && s.keyword !== 'elsif') continue;
    const conds = (s.input && s.input.conditions) || [];
    for (const c of conds) {
      if (!mentionsType(c.lhs) || c.operand !== 'equals_to') continue;
      const type = String(c.rhs).trim().toUpperCase();
      const actions = [...walk(s.block)].filter((x) => x.keyword === 'action');
      const stub = actions.some((x) => /replace this action/i.test(x.comment || ''));
      const hard = [];
      for (const a of actions) {
        const t = asText(a.input).replace(/\\"/g, '"').replace(/#\{[^}]*\}/g, '').replace(/=_dp\([^)]*\)/g, '');
        const emails = t.match(/[\w.+-]+@[\w-]+\.[\w.]+/g);
        if (emails) hard.push(...emails.map((e) => `hard-coded address ${e}`));
        if (/principal_name|get_user_by/i.test(a.name || '')) hard.push(`a user lookup step (${a.provider}.${a.name}): check it is not tied to one person's account`);
      }
      res.types.push({
        type,
        step: s.number,
        actions: actions.map((a) => `${a.provider}.${a.name}${a.skip ? ' (disabled)' : ''}`),
        usesReceiver: actions.some((a) => usesReceiver(a.input)),
        stub,
        warnings: hard,
        status: stub ? 'PLACEHOLDER (its comment says to replace it; check what it really does before offering it)' : actions.length ? (actions.every((a) => a.skip) ? 'DISABLED' : 'implemented') : 'EMPTY',
      });
    }
  }
  if (!res.types.length) res.notes.push('Could not find any branch on the notification type. Read the recipe by hand.');
  const hasCatch = [...walk(d.code.block)].some((s) => s.keyword === 'catch');
  if (hasCatch) res.notes.push('The recipe has its own catch: a failing channel (for example a broken connection) is reported to the Super Admin recipe, not to the user.');

  // LT-002 columns and routing model.
  const lt2 = findFiles(dir, /lt_002.*\.lookup_table\.json$/i)[0];
  if (lt2) res.lt002Columns = readJson(lt2).schema.filter((c) => !/^Untitled column/i.test(c.label)).map((c) => c.label);
  const pln = findFiles(dir, /project_level_notifications.*\.recipe\.json$/i)[0];
  res.routing.projectLevelNotificationsRecipe = Boolean(pln);
  const props = findFiles(dir, /\.properties\.json$/i);
  const names = new Set();
  for (const p of props) { const t = fs.readFileSync(p, 'utf8'); for (const m of t.matchAll(/Accl\.AOF\.[A-Za-z_]+|super_admin/g)) names.add(m[0]); }
  res.properties = [...names].sort();
  return res;
}

function print(res) {
  console.log(`AOF project folder: ${res.project}`);
  if (res.errorNotification) {
    console.log(`Error Notification: ${res.errorNotification.name}  (${res.errorNotification.file})`);
    console.log(`  connectors: ${res.errorNotification.connectors.join(', ')}`);
  }
  console.log('\nNotification options this install offers (LT-002 "Notification Type" values):');
  if (!res.types.length) console.log('  none found');
  for (const t of res.types) {
    console.log(`  ${t.type.padEnd(8)} ${t.status}`);
    console.log(`           steps: ${t.actions.join(', ') || '(none)'}`);
    console.log(`           uses the LT-002 Receiver: ${t.usesReceiver ? 'yes' : 'no (check what it needs)'}`);
    for (const w of t.warnings) console.log(`           WARNING ${w}`);
  }
  if (res.lt002Columns.length) console.log(`\nLT-002 columns: ${res.lt002Columns.join(' | ')}`);
  console.log(`Project-level routing recipe present: ${res.routing.projectLevelNotificationsRecipe ? 'yes' : 'no'}`);
  if (res.properties.length) console.log(`AOF properties found: ${res.properties.join(', ')}`);
  for (const n of res.notes) console.log(`NOTE ${n}`);
  console.log('\nOffer the user ONLY the implemented types. Anything else (a channel they asked for that is missing, a STUB, a DISABLED branch) is a gap to explain; adding a channel changes a shared recipe and needs the owner\'s agreement.');
}

const args = process.argv.slice(2);
if (!args[0]) { console.log('usage: aof-channels.js <hydrated AOF project folder> [--json]'); process.exit(0); }
try {
  const res = analyse(args[0]);
  if (args.includes('--json')) console.log(JSON.stringify(res, null, 2)); else print(res);
} catch (e) { console.error('ERROR: ' + e.message); process.exit(1); }
