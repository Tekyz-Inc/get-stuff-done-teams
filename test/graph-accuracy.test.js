'use strict';

/**
 * Five ways the graph gave a wrong answer with no warning (self-scan 2026-12-09, TD-302..306),
 * each run through the real `gsd-t graph` command on a small project.
 *
 * [RULE] reindex-tier-never-silently-downgraded
 * [RULE] member-call-resolved-by-last-segment-confirmed-on-line
 * [RULE] javascript-parsed-with-the-jsx-grammar
 * [RULE] caller-lookup-ignores-the-line-suffix
 * [RULE] dangling-import-is-a-relative-path-with-no-file
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const GSDT = path.join(__dirname, '..', 'bin', 'gsd-t.js');
let DB;
try { DB = require('better-sqlite3'); } catch (_e) { DB = null; }
const SKIP = DB ? false : 'better-sqlite3 not installed';

function mkProject(files) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gsdt-acc-')));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['add', '.'], { cwd: dir });
  return { dir, rm: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

function graph(dir, args) {
  const r = spawnSync(process.execPath, [GSDT, 'graph'].concat(args), { cwd: dir, encoding: 'utf8', timeout: 240000, maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(r.stdout);
}

/** Every caller the answer names, compiler-resolved or name-matched. */
function callersOf(out) {
  const named = out.nameMatched ? out.nameMatched.callers : [];
  return out.results.concat(named);
}

function fileTier(dir, rel) {
  const db = new DB(path.join(dir, '.gsd-t', 'graphDB', 'graph.db'), { readonly: true });
  try { return db.prepare('SELECT tier FROM files WHERE file = ?').get(rel).tier; } finally { db.close(); }
}

test('JSX in a .js file: components after the first JSX block and calls inside JSX are indexed', { skip: SKIP }, () => {
  const t = mkProject({
    'src/App.js': [
      'function helper() { return 1; }',
      'function other() { return 2; }',
      'function third() { return 3; }',
      'function App() { helper(); return <div className="a">{other()}</div>; }',
      'function Two() { return <span>{third()}</span>; }',
      'module.exports = { App, Two };',
      '',
    ].join('\n'),
  });
  try {
    const third = graph(t.dir, ['who-calls', 'third']);
    assert.equal(third.ok, true, JSON.stringify(third));
    assert.ok(callersOf(third).some((c) => c.includes('#Two')), `Two calls third: ${JSON.stringify(third)}`);
    const other = graph(t.dir, ['who-calls', 'other']);
    assert.ok(callersOf(other).some((c) => c.includes('#App')), `App calls other inside JSX: ${JSON.stringify(other)}`);
  } finally { t.rm(); }
});

test('a call written as module.fn() is found by who-calls', { skip: SKIP }, () => {
  const t = mkProject({
    'src/util.js': 'function add(a, b) { return a + b; }\nmodule.exports = { add };\n',
    'src/main.js': 'const util = require("./util");\nfunction run() { return util.add(1, 2); }\nmodule.exports = { run };\n',
  });
  try {
    const r = graph(t.dir, ['who-calls', 'add']);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(callersOf(r).some((c) => c.includes('src/main.js#run')), JSON.stringify(r));
    // Where the compiler looked at main.js, the caller must be a compiler result, not a hint.
    if (fileTier(t.dir, 'src/main.js') === 'compiler-accurate') {
      assert.ok(r.results.some((c) => c.includes('src/main.js#run')), `compiler-accurate file, caller only name-matched: ${JSON.stringify(r)}`);
    }
  } finally { t.rm(); }
});

test('dangling lists the one import that leads nowhere, not packages, data files or resolved calls', { skip: SKIP }, () => {
  const t = mkProject({
    'src/util.js': 'function add(a, b) { return a + b; }\nmodule.exports = { add };\n',
    'src/data.json': '{"a":1}\n',
    'src/main.js': [
      'const fs = require("fs");',
      'const { add } = require("./util");',
      'const data = require("./data.json");',
      'const settings = require("./data");',
      'const gone = require("./gone");',
      'function run() { return add(1, 2) + fs.constants.F_OK + data.a + settings.a + gone; }',
      'module.exports = { run };',
      '',
    ].join('\n'),
  });
  try {
    const r = graph(t.dir, ['query', 'dangling']);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(r.results.map((x) => `${x.kind} ${x.src} -> ${x.dst}`), ['IMPORT src/main.js -> src/gone']);
  } finally { t.rm(); }
});

test('a function with a caller is not dead code, and one a test calls is not untested', { skip: SKIP }, () => {
  const t = mkProject({
    'src/impl.js': 'function helper() { return 1; }\nfunction run() { return helper(); }\nfunction unused() { return 0; }\n',
    'test/impl.test.js': 'const { helper } = require("../src/impl-entry");\nfunction checks() { return helper(); }\nchecks();\n',
    'src/impl-entry.js': 'function helper() { return 2; }\nmodule.exports = { helper };\n',
  });
  try {
    const dead = graph(t.dir, ['query', 'dead-code']);
    assert.equal(dead.ok, true, JSON.stringify(dead));
    const deadIds = dead.results.map((x) => x.funcId);
    assert.ok(!deadIds.some((id) => id.startsWith('src/impl.js#helper')), `helper is called by run: ${JSON.stringify(deadIds)}`);
    assert.ok(deadIds.some((id) => id.startsWith('src/impl.js#unused')), `unused really has no caller: ${JSON.stringify(deadIds)}`);

    const forward = graph(t.dir, ['query', 'test-impl']);
    const resolved = forward.results.some((x) => x.implFuncs.some((f) => f.startsWith('src/impl-entry.js#helper')));
    // Coverage is only claimed where the compiler resolved the test's call; without the
    // TypeScript indexer the call stays unresolved and the function is rightly "untested".
    if (resolved) {
      const untested = graph(t.dir, ['query', 'test-impl', '--inverse']).results.map((x) => x.funcId);
      assert.ok(!untested.some((id) => id.startsWith('src/impl-entry.js#helper')), `a test calls helper: ${JSON.stringify(untested)}`);
    }
  } finally { t.rm(); }
});

test('editing a file keeps its shortcut imports resolved and its tier honest', { skip: SKIP }, () => {
  const t = mkProject({
    'tsconfig.json': JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] }, strict: false }, include: ['src'] }) + '\n',
    'src/lib/db.ts': 'export const db = { rows: 1 };\n',
    'src/app/page.ts': 'import { db } from "@/lib/db";\nexport function page() { return db.rows; }\n',
  });
  try {
    const before = graph(t.dir, ['who-imports', 'src/lib/db.ts']);
    assert.deepEqual(before.results, ['src/app/page.ts'], JSON.stringify(before));
    const tierBefore = fileTier(t.dir, 'src/app/page.ts');

    fs.appendFileSync(path.join(t.dir, 'src/app/page.ts'), '// edited after the index\n');
    const after = graph(t.dir, ['who-imports', 'src/lib/db.ts']);
    assert.deepEqual(after.results, ['src/app/page.ts'], `the edited importer is still an importer: ${JSON.stringify(after)}`);

    const tierAfter = fileTier(t.dir, 'src/app/page.ts');
    if (tierBefore === 'compiler-accurate' || tierBefore === 'compiler-partial') {
      assert.equal(tierAfter, 'tree-sitter-floor-STALE-SCIP', 'a compiler-checked file re-read without the compiler says so');
    }
  } finally { t.rm(); }
});

test('a generator function is an entity, and a call to a variable holding a function is not dangling', { skip: SKIP }, () => {
  const t = mkProject({
    'src/gen.js': [
      'const { promisify } = require("util");',
      'const wait = promisify(setTimeout);',
      'function* numbers() { yield 1; }',
      'async function run() { await wait(1); return Array.from(numbers()); }',
      'module.exports = { run };',
      '',
    ].join('\n'),
  });
  try {
    const who = graph(t.dir, ['who-calls', 'numbers']);
    assert.equal(who.ok, true, JSON.stringify(who));
    assert.ok(callersOf(who).some((c) => c.includes('src/gen.js#run')), JSON.stringify(who));
    const dangling = graph(t.dir, ['query', 'dangling']);
    assert.deepEqual(dangling.results, [], JSON.stringify(dangling.results));
  } finally { t.rm(); }
});
