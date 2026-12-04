#!/usr/bin/env node
'use strict';
/**
 * aof-wire.js: edit a hydrated Workato recipe file (*.recipe.json) so that failures are classified
 * and published to the AOF pub/sub topic. No dependencies; Node >= 18.
 *
 * Commands (run with no arguments for help):
 *   inspect    <recipe.json>                      what the recipe does today: trigger, try/catch, publishes, error stops
 *   roundtrip  <recipe.json...>                   check that the file survives parse + write byte for byte
 *   find-topic <dir>                              find the AOF topic reference used by already wired recipes
 *   classifier --dir <project> --prefix XXX ...   write the classifier function and its rules table
 *   wire       <recipe.json> --prefix XXX ...     wrap or extend catches, then wire the classifier
 *
 * The edit is made on the hydrated JSON (not through the recipe builder, which rewrites some settings).
 * Every write is preceded by a round-trip check, so the diff holds only the intended change.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const TEMPLATES = path.join(__dirname, '..', 'templates');

// ---------------------------------------------------------------- small helpers
const hex8 = () => crypto.randomBytes(4).toString('hex');
const uuid = () => crypto.randomUUID();

/** Serialise exactly as `wk pull` writes recipe files. */
function ser(o) {
  return JSON.stringify(o, null, 2).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026') + '\n';
}

function load(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const d = JSON.parse(raw);
  if (ser(d) !== raw) {
    throw new Error(`${file}: does not round-trip byte for byte (pull the project again with wk, then retry). Refusing to edit.`);
  }
  return d;
}

/** New objects get alphabetical keys, as wk writes them, so the diff stays small. */
function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = sortKeys(v[k]);
    return out;
  }
  return v;
}

function* walk(steps) {
  for (const s of steps || []) {
    yield s;
    if (s.block) yield* walk(s.block);
  }
}

function renumber(code) {
  let n = 0;
  const go = (steps) => {
    for (const s of steps) {
      n += 1;
      s.number = n;
      if (s.block) go(s.block);
    }
  };
  go(code.block);
}

function numberingIsClean(code) {
  const before = [...walk(code.block)].map((s) => s.number);
  const copy = JSON.parse(JSON.stringify(code));
  renumber(copy);
  const after = [...walk(copy.block)].map((s) => s.number);
  return before.length === after.length && before.every((v, i) => v === after[i]);
}

const pill = (provider, line, p) =>
  `#{_dp('${JSON.stringify({ pill_type: 'output', provider, line, path: p })}')}`;
const jobPill = (p) => `#{_dp('${JSON.stringify({ pill_type: 'job_context', path: p })}')}`;

function ensureProvider(d, provider) {
  if (!d.config.some((x) => x.provider === provider)) {
    d.config.push({ account_id: null, keyword: 'application', provider, skip_validation: false });
  }
}

function parseArgs(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) opt[k] = true;
      else {
        i++;
        if (opt[k] === undefined) opt[k] = next;
        else if (Array.isArray(opt[k])) opt[k].push(next);
        else opt[k] = [opt[k], next];
      }
    } else pos.push(a);
  }
  return { pos, opt };
}

// ---------------------------------------------------------------- step builders
function makeDeclare(name, value) {
  const as = 'declare_variable_' + hex8().slice(0, 4);
  return sortKeys({
    as,
    extended_input_schema: [{ control_type: 'text', extends_schema: false, hint: 'Default value for the variable', label: 'Default value', name: 'value', optional: true, sticky: true, strip_interpolation: true, type: 'string' }],
    extended_output_schema: [{ control_type: 'text', extends_schema: false, label: name, name: 'value', type: 'string' }],
    input: { name, type: 'string', value },
    keyword: 'action', name: 'declare_variable', number: 0, provider: 'workato_variable', skip: false, uuid: uuid(),
    visible_config_fields: ['name', 'type', 'value'],
  });
}

function makeUpdate(decl, valuePill, label) {
  const ref = `${decl.uuid}:${decl.as}`;
  return sortKeys({
    as: 'update_variables_' + hex8().slice(0, 4),
    dynamicPickListSelection: { name: [{ label, value: ref }] },
    extended_input_schema: [{ control_type: 'text', extends_schema: false, hint: 'Provide a value for the variable. When the value is not supplied, the variable is not updated.<br>To clear the value, set the value to <b>nil</b> in formula mode.', label, name: 'value', optional: true, sticky: true, strip_interpolation: true, type: 'string' }],
    extended_output_schema: [],
    input: { name: ref, value: valuePill },
    keyword: 'action', name: 'update_variables', number: 0, provider: 'workato_variable', skip: false, uuid: uuid(),
    visible_config_fields: ['name', 'value'],
  });
}

function newTry(body, comment) {
  return sortKeys({ block: body, comment, input: {}, keyword: 'try', number: 0, skip: false, uuid: uuid() });
}

function newCatch(children, comment) {
  return sortKeys({ as: hex8(), block: children, comment, input: { max_retry_count: '0', retry_interval: '2' }, keyword: 'catch', number: 0, skip: false, uuid: uuid() });
}

function makeStop(catchAs, text) {
  return sortKeys({
    as: hex8(),
    input: { stop_reason: `${text}: ${pill('catch', catchAs, ['message'])}`, stop_with_error: 'true' },
    keyword: 'stop', number: 0, uuid: uuid(),
  });
}

function makeCallClassifier(catchAs, defaultCode, cls) {
  const prop = (name, label, optional = true) => ({ control_type: 'text', label, name, optional, type: 'string' });
  return sortKeys({
    as: hex8(),
    dynamicPickListSelection: { flow_id: cls.name },
    extended_input_schema: [{ label: 'Parameters', name: 'parameters', properties: [prop('message', 'Error message'), prop('adapter', 'Adapter of the failing step'), prop('default_code', 'Default error code', false)], type: 'object' }],
    extended_output_schema: [{ label: 'Result', name: 'result', properties: [prop('code', 'Error code', false), prop('ignore', 'Ignore (true or false)', false)], type: 'object' }],
    input: {
      flow_id: { folder: cls.folder, name: cls.name, zip_name: cls.zip },
      parameters: { message: pill('catch', catchAs, ['message']), adapter: pill('catch', catchAs, ['adapter']), default_code: defaultCode },
    },
    keyword: 'action', name: 'call_recipe', number: 0, provider: 'workato_recipe_function', skip: false, uuid: uuid(),
  });
}

function makeIfNotTrue(decl, children, comment) {
  return sortKeys({
    as: 'if_' + hex8().slice(0, 4), comment, extended_input_schema: [], extended_output_schema: [],
    input: { conditions: [{ lhs: pill('workato_variable', decl.as, ['value']), operand: 'not_equals_to', rhs: 'true' }], operand: 'and', type: 'compound' },
    keyword: 'if', number: 0, skip: false, uuid: uuid(), block: children,
  });
}

/** The publish step. `ctx` carries identifier, transaction text, async flag, custom fields and the topic reference. */
function makePublish(catchAs, code, ctx) {
  const schema = JSON.parse(fs.readFileSync(path.join(TEMPLATES, 'publish-extended-input-schema.json'), 'utf8'));
  const eh = {
    errorDetails: {
      errorCode: code,
      errorMessage: pill('catch', catchAs, ['message']),
      parentJobID: ctx.callable ? jobPill(['calling_job_id']) : jobPill(['job_id']),
      stackTrace: ['adapter', 'action', 'line_number', 'type'].map((k, i) => `${['adapter', 'action', 'line', 'type'][i]}=${pill('catch', catchAs, [k])}`).join('; '),
    },
    jobDetails: {
      dateTime: '=now',
      identifier: ctx.identifier,
      jobID: jobPill(['job_id']),
      recipeID: jobPill(['recipe_id']),
      recipe_path: jobPill(['recipe_path']),
      transactionDescription: ctx.txDesc,
      transactionType: ctx.txType,
      trigger_async: ctx.async,
    },
  };
  if (ctx.custom && ctx.custom.length) eh.customData = { customFields: ctx.custom.map(([key, value]) => ({ key, value })) };
  return sortKeys({
    as: hex8(),
    comment: ctx.comment || 'Publishes to the shared AOF error topic. The final code comes from the classifier.',
    dynamicPickListSelection: { topic_id: ctx.topic.name },
    extended_input_schema: schema,
    input: { message: { errorHandlingData: eh }, topic_id: ctx.topic },
    keyword: 'action', name: 'publish_to_topic', provider: 'workato_pub_sub', uuid: uuid(), number: 0,
    toggleCfg: { 'message.errorHandlingData.jobDetails.trigger_async': true },
  });
}

// ---------------------------------------------------------------- recipe-level operations
const isErrorStop = (x) => (x.keyword === 'stop' || x.name === 'stop') && String((x.input || {}).stop_with_error) === 'true';

/**
 * Put a classifier call in front of the publish in every catch that has one. The call sits in its own small try/catch
 * so a failure of the classifier can never swallow the alert; the recipe's default code is the fallback.
 * Returns the number of catches wired.
 */
function wireClassifier(d, defaultCodes, cls) {
  let n = 0;
  const cats = [...walk(d.code.block)].filter((s) => s.keyword === 'catch');
  let idx = -1;
  for (const cat of cats) {
    const pubs = cat.block.filter((s) => s.provider === 'workato_pub_sub');
    if (!pubs.length) continue;
    idx += 1;
    if ([...walk(cat.block)].some((s) => s.name === 'call_recipe')) continue; // already wired
    const pub = pubs[0];
    const def = defaultCodes[Math.min(idx, defaultCodes.length - 1)];
    const codeDecl = makeDeclare('final_code', def);
    const skipDecl = makeDeclare('skip_publish', 'false');
    const call = makeCallClassifier(cat.as, def, cls);
    const up1 = makeUpdate(codeDecl, pill('workato_recipe_function', call.as, ['result', 'code']), 'final_code');
    const up2 = makeUpdate(skipDecl, pill('workato_recipe_function', call.as, ['result', 'ignore']), 'skip_publish');
    const inner = newCatch([], 'If the classifier is unavailable the default code is kept and the error is still published.');
    const classifyTry = newTry([call, up1, up2, inner], 'Looks up the error code from the classification rules. A failure here must never stop the alert.');
    pub.input.message.errorHandlingData.errorDetails.errorCode = pill('workato_variable', codeDecl.as, ['value']);
    const rest = cat.block.filter((s) => s !== pub);
    const inside = [pub, ...rest.filter(isErrorStop)];
    const outside = rest.filter((s) => !isErrorStop(s));
    const guarded = makeIfNotTrue(skipDecl, inside, 'Skip when the classifier says the error is harmless (ignore = true): no alert and no failed run. Anything that returns a result to the caller stays outside so the caller always gets one.');
    cat.block = [codeDecl, skipDecl, classifyTry, guarded, ...outside];
    n += 1;
  }
  for (const p of ['workato_variable', 'workato_recipe_function', 'workato_pub_sub']) ensureProvider(d, p);
  renumber(d.code);
  return n;
}

/** Resolve an --identifier / --custom value. */
function resolveValue(spec, trigger) {
  if (spec === undefined || spec === 'job_id') return jobPill(['job_id']);
  if (spec.startsWith('text:')) return spec.slice(5);
  if (spec.startsWith('trigger:')) return pill(trigger.provider, trigger.as, spec.slice(8).split('.'));
  if (spec.startsWith('pill:')) return spec.slice(5); // a ready-made pill or formula string
  throw new Error(`Cannot read value "${spec}". Use job_id, text:<words>, trigger:<path.with.dots> or pill:<ready made pill>.`);
}

function topicFrom(opt) {
  if (opt['topic-from']) {
    const d = JSON.parse(fs.readFileSync(opt['topic-from'], 'utf8'));
    for (const s of walk(d.code.block)) {
      if (s.provider === 'workato_pub_sub' && s.input && s.input.topic_id && typeof s.input.topic_id === 'object') return s.input.topic_id;
    }
    throw new Error(`${opt['topic-from']}: no pub/sub step with a topic reference found.`);
  }
  return {
    folder: opt['topic-folder'] || 'Event Streams Topics',
    folder_full_path: opt['topic-folder-path'] || 'Home/Event Streams Topics',
    name: opt['topic-name'] || 'AOF | PS-001 | AOF_Topic',
    zip_name: opt['topic-zip'] || 'Event Streams Topics/aof_ps_001_aof_topic.topic.json',
  };
}

function classifierRef(opt, prefix) {
  const folder = opt['functions-folder'] || 'Functions';
  const lower = prefix.toLowerCase();
  return {
    folder,
    name: opt['classifier-name'] || `[${prefix}] LF | 002 Classify error`,
    zip: opt['classifier-zip'] || `${folder}/${lower}_lf_002_classify_error.recipe.json`,
  };
}

// ---------------------------------------------------------------- commands
function cmdInspect(file) {
  const d = load(file);
  const c = d.code;
  const lines = [];
  const callable = c.provider === 'workato_recipe_function';
  lines.push(`Recipe: ${d.name}`);
  lines.push(`Trigger: ${c.provider}.${c.name} (as "${c.as}")  => ${callable ? 'callable function (parentJobID = calling_job_id, trigger_async false unless called async)' : 'top-level (parentJobID = job_id, trigger_async true)'}`);
  lines.push(`Config providers: ${d.config.map((x) => x.provider).join(', ')}`);
  const missing = [...new Set([...walk(c.block)].map((s) => s.provider).filter(Boolean))].filter((p) => !d.config.some((x) => x.provider === p));
  if (missing.length) lines.push(`WARNING providers used but not in config: ${missing.join(', ')}`);
  lines.push(`Round trip: ok.  Step numbering: ${numberingIsClean(c) ? 'ok' : 'NOT clean (will be renumbered on edit)'}`);
  lines.push('Steps:');
  const show = (steps, depth) => {
    for (const s of steps) {
      const bits = [s.keyword, s.provider, s.name].filter(Boolean).join(' ');
      let extra = '';
      if (s.keyword === 'catch') extra = ` <catch as "${s.as}">`;
      if (s.provider === 'workato_pub_sub') extra = ' <PUBLISHES TO AOF>';
      if (isErrorStop(s)) extra = ' <stop WITH ERROR>';
      if (s.skip) extra += ' <disabled>';
      if (s.name === 'call_recipe' || s.name === 'call_recipe_async') extra += s.name.endsWith('async') ? ' <async call>' : ' <call>';
      lines.push(`${'  '.repeat(depth)}${String(s.number).padStart(2)} ${bits}${extra}${s.comment ? '  // ' + String(s.comment).slice(0, 60) : ''}`);
      if (s.block) show(s.block, depth + 1);
    }
  };
  show(c.block, 1);
  const cats = [...walk(c.block)].filter((s) => s.keyword === 'catch');
  const withPub = cats.filter((x) => [...walk(x.block)].some((s) => s.provider === 'workato_pub_sub')).length;
  const wired = cats.filter((x) => [...walk(x.block)].some((s) => s.name === 'call_recipe')).length;
  lines.push(`Summary: ${cats.length} catch block(s), ${withPub} publish to AOF, ${wired} use the classifier.`);
  if (!cats.length) lines.push('Advice: no try/catch at all, so use `wire --mode wrap`.');
  else if (withPub < cats.length) lines.push('Advice: some catches do not publish; `wire --mode catches` adds a publish to those.');
  else if (wired < withPub) lines.push('Advice: publishes exist without the classifier; `wire --mode classify` adds it.');
  console.log(lines.join('\n'));
}

function cmdRoundtrip(files) {
  let bad = 0;
  for (const f of files) {
    try { load(f); console.log(`ok       ${f}`); } catch (e) { bad += 1; console.log(`DIFFERS  ${f}`); }
  }
  process.exit(bad ? 1 : 0);
}

function cmdFindTopic(dir) {
  const hits = new Map();
  const scan = (p) => {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      const q = path.join(p, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) scan(q); } else if (e.name.endsWith('.recipe.json')) {
        try {
          const d = JSON.parse(fs.readFileSync(q, 'utf8'));
          for (const s of walk(d.code.block)) {
            const t = s.provider === 'workato_pub_sub' && s.input && s.input.topic_id;
            if (t && typeof t === 'object') { const k = JSON.stringify(t); if (!hits.has(k)) hits.set(k, q); }
          }
        } catch (_) { /* not a recipe */ }
      }
    }
  };
  scan(dir);
  if (!hits.size) { console.log('No wired recipe found. Pass --topic-name/--topic-zip to `wire`, or wire one recipe by hand first.'); return; }
  for (const [k, f] of hits) console.log(`${k}\n  (seen in ${f})`);
}

function substitute(text, prefix) {
  return text.replace(/\{\{PREFIX\}\}/g, prefix).replace(/\{\{prefix\}\}/g, prefix.toLowerCase());
}

function cmdClassifier(opt) {
  if (!opt.dir || !opt.prefix) throw new Error('classifier needs --dir <hydrated project folder> and --prefix <XXX>');
  const prefix = String(opt.prefix).toUpperCase();
  const folder = opt['functions-folder'] || 'Functions';
  const lower = prefix.toLowerCase();
  const recipePath = path.join(opt.dir, folder, `${lower}_lf_002_classify_error.recipe.json`);
  const tablePath = path.join(opt.dir, `${lower}_lt_001_error_classification_rules.lookup_table.json`);
  for (const p of [recipePath, tablePath]) if (fs.existsSync(p) && !opt.force) throw new Error(`${p} exists (use --force to overwrite)`);
  fs.mkdirSync(path.dirname(recipePath), { recursive: true });
  fs.writeFileSync(recipePath, substitute(fs.readFileSync(path.join(TEMPLATES, 'classifier-recipe.template.json'), 'utf8'), prefix));
  fs.writeFileSync(tablePath, substitute(fs.readFileSync(path.join(TEMPLATES, 'classifier-rules-table.template.json'), 'utf8'), prefix));
  console.log(`wrote ${recipePath}\nwrote ${tablePath}`);
  console.log('Next: wk push --dry-run (list must be exactly these two files), push, then start the classifier and load the rules (see references/classifier.md).');
}

function cmdWire(file, opt) {
  if (!opt.prefix || !opt.code) throw new Error('wire needs --prefix <XXX> and --code <default error code> (comma separated: one per catch, in order)');
  const prefix = String(opt.prefix).toUpperCase();
  const mode = opt.mode || 'wrap';
  const d = load(file);
  const c = d.code;
  const trigger = { provider: c.provider, as: c.as };
  const codes = String(opt.code).split(',').map((s) => s.trim());
  const cls = classifierRef(opt, prefix);
  const callable = c.provider === 'workato_recipe_function';
  const ctx = {
    callable,
    async: opt.async === undefined ? (callable ? 'false' : 'true') : String(opt.async),
    identifier: resolveValue(opt.identifier, trigger),
    txType: opt['tx-type'] || 'Recipe run',
    txDesc: opt['tx-desc'] || d.name,
    topic: topicFrom(opt),
    custom: [].concat(opt.custom || []).map((kv) => {
      const i = kv.indexOf('=');
      if (i < 1) throw new Error(`--custom wants key=value, got "${kv}"`);
      return [kv.slice(0, i), resolveValue(kv.slice(i + 1), trigger)];
    }),
  };
  const report = [];

  if (mode === 'wrap') {
    if ([...walk(c.block)].some((s) => s.provider === 'workato_pub_sub')) {
      throw new Error('This recipe already publishes to AOF. Use --mode catches or --mode classify.');
    }
    const ct = newCatch([], 'Publish to AOF, then fail the job so the run shows as failed.');
    ct.block.push(makePublish(ct.as, codes[0], ctx));
    if (!opt['no-stop']) ct.block.push(makeStop(ct.as, `${ctx.txDesc} failed`));
    c.block = [newTry([...c.block, ct], 'Whole body: any failure is classified and published to AOF.')];
    ensureProvider(d, 'workato_pub_sub');
    report.push('wrapped the whole body in one try/catch');
  } else if (mode === 'catches') {
    let i = 0;
    for (const cat of [...walk(c.block)].filter((s) => s.keyword === 'catch')) {
      if (cat.block.some((s) => s.provider === 'workato_pub_sub')) continue;
      cat.block.unshift(makePublish(cat.as, codes[Math.min(i, codes.length - 1)], ctx));
      i += 1;
    }
    ensureProvider(d, 'workato_pub_sub');
    report.push(`added a publish to ${i} catch block(s) that had none`);
  } else if (mode !== 'classify') {
    throw new Error(`Unknown --mode ${mode}. Use wrap, catches or classify.`);
  }

  renumber(c);
  if (!opt['no-classifier']) report.push(`wired the classifier into ${wireClassifier(d, codes, cls)} catch block(s)`);
  if (!numberingIsClean(c)) throw new Error('Step numbering is not clean after the edit; nothing written.');
  const out = opt.out || file;
  fs.writeFileSync(out, ser(d));
  console.log(`${out}: ${report.join('; ')}`);
  console.log('Next: wk lint, wk push --dry-run (the list must be exactly the recipes you meant), push, then confirm every recipe that was running still is.');
}

function help() {
  console.log(`aof-wire.js <command>

  inspect    <recipe.json>
  roundtrip  <recipe.json> [more files]
  find-topic <folder with hydrated recipes>
  classifier --dir <project folder> --prefix XXX [--functions-folder "Functions"] [--force]
  wire       <recipe.json> --prefix XXX --code XXX-AREA-001[,second,...] [options]

wire options
  --mode wrap|catches|classify   wrap: one try/catch around the whole body (default)
                                 catches: add a publish to existing catches that have none
                                 classify: only add the classifier to catches that already publish
  --identifier job_id|text:<words>|trigger:<path>   what the alert calls "the record" (default job_id)
  --custom key=trigger:<path> | key=text:<x>        extra fields printed under the alert (repeatable)
  --tx-type <text> --tx-desc <text>                  wording in the alert
  --async true|false     default: true for a top-level recipe, false for a callable function
  --no-stop              leave out the stop with error (use when the recipe must return a result instead)
  --no-classifier        publish with the fixed code only
  --topic-from <wired recipe.json>   copy the AOF topic reference from a recipe that already publishes
  --topic-name/--topic-zip/--topic-folder/--topic-folder-path   or give it by hand
  --functions-folder <name>   folder holding the classifier function (default "Functions")
  --classifier-name/--classifier-zip   when the classifier is not "[XXX] LF | 002 Classify error"
  --out <file>           write elsewhere instead of in place`);
}

function main() {
  const { pos, opt } = parseArgs(process.argv.slice(2));
  const cmd = pos[0];
  try {
    if (cmd === 'inspect' && pos[1]) cmdInspect(pos[1]);
    else if (cmd === 'roundtrip' && pos[1]) cmdRoundtrip(pos.slice(1));
    else if (cmd === 'find-topic' && pos[1]) cmdFindTopic(pos[1]);
    else if (cmd === 'classifier') cmdClassifier(opt);
    else if (cmd === 'wire' && pos[1]) cmdWire(pos[1], opt);
    else help();
  } catch (e) {
    console.error('ERROR: ' + e.message);
    process.exit(1);
  }
}

if (require.main === module) main();
module.exports = { ser, load, walk, renumber, wireClassifier, makePublish };
