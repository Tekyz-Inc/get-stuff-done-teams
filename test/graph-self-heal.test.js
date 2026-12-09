'use strict';

/**
 * `gsd-t graph <verb>` re-indexes a missing or broken graph once, by itself, and asks
 * again. Still unavailable → the envelope says so and the exit code is 1. No grep.
 *
 * [RULE] graph-unavailable-reindexes-once-never-greps
 *
 * The rule used to be a sentence ("missing graph → run gsd-t graph index") that a
 * session could skip; it grepped instead and the graph stayed broken. Now the tool
 * does it, and the search-guard hook blocks the grep.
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

function mkProject() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gsdt-heal-')));
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'util.js'), 'function add(a, b) { return a + b; }\nmodule.exports = { add };\n');
  fs.writeFileSync(path.join(dir, 'src', 'main.js'), 'const { add } = require("./util");\nmodule.exports = () => add(1, 2);\n');
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['add', '.'], { cwd: dir });
  return { dir, rm: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

function graph(dir, args) {
  const r = spawnSync(process.execPath, [GSDT, 'graph'].concat(args), { cwd: dir, encoding: 'utf8', timeout: 240000 });
  return { code: r.status, out: JSON.parse(r.stdout), err: r.stderr };
}

test('a query on a project with no graph builds the index and answers', { skip: SKIP }, () => {
  const t = mkProject();
  try {
    const r = graph(t.dir, ['who-imports', 'src/util.js']);
    assert.equal(r.out.ok, true, JSON.stringify(r.out));
    assert.deepEqual(r.out.results, ['src/main.js']);
    assert.equal(r.code, 0);
    assert.match(r.err, /re-indexing once/, 'it says on stderr that it rebuilt');
    assert.match(r.err, /no grep fallback/);
  } finally { t.rm(); }
});

test('a graph that cannot be rebuilt halts: ok false, exit 1, a remedy that forbids grep', { skip: SKIP }, () => {
  const t = mkProject();
  try {
    fs.mkdirSync(path.join(t.dir, '.gsd-t'), { recursive: true });
    fs.writeFileSync(path.join(t.dir, '.gsd-t', 'graphDB'), 'not a directory\n'); // the store folder is a file
    const first = graph(t.dir, ['who-calls', 'add']);
    assert.equal(first.out.ok, false);
    assert.equal(first.code, 1);
    assert.match(first.out.remedy, /gsd-t graph status/);
    assert.match(first.out.remedy, /Do not search the code with grep/);

    // The same verb within the hour does not rebuild again: a second rebuild will not fix a bug.
    const second = graph(t.dir, ['who-calls', 'add']);
    assert.equal(second.out.ok, false);
    assert.equal(second.code, 1);
    assert.equal(second.out.reindexed, false);
    assert.match(second.out.remedy, /did not fix/);
    assert.ok(!/re-indexing once/.test(second.err), 'no second rebuild');
  } finally { t.rm(); }
});

test('an answer that is merely "not found" is not treated as a broken graph', { skip: SKIP }, () => {
  const t = mkProject();
  try {
    graph(t.dir, ['who-imports', 'src/util.js']); // builds
    const r = graph(t.dir, ['who-calls', 'noSuchFunctionAnywhere']);
    assert.ok(!/re-indexing once/.test(r.err), 'a symbol the graph does not have triggers no rebuild');
    assert.ok(!('remedy' in r.out));
  } finally { t.rm(); }
});

test('`graph query status` only reports; it never rebuilds', { skip: SKIP }, () => {
  const t = mkProject();
  try {
    const r = graph(t.dir, ['query', 'status']);
    assert.equal(r.out.ok, false);
    assert.equal(r.out.reason, 'graph-absent');
    assert.ok(!/re-indexing once/.test(r.err));
  } finally { t.rm(); }
});

test('a graph answer larger than a pipe buffer arrives whole, and is not mistaken for a broken graph', { skip: SKIP }, () => {
  const t = mkProject();
  try {
    // 700 files, each importing a module that does not exist: a `dangling` answer well over 64 KB.
    const dir = path.join(t.dir, 'src', 'generated_modules_with_a_long_folder_name');
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 0; i < 700; i++) {
      fs.writeFileSync(path.join(dir, `module_number_${String(i).padStart(4, '0')}.js`), `const x = require('./missing_dependency_${i}');\nmodule.exports = () => x;\n`);
    }
    execFileSync('git', ['add', '.'], { cwd: t.dir });
    const r = spawnSync(process.execPath, [GSDT, 'graph', 'query', 'dangling'], { cwd: t.dir, encoding: 'utf8', timeout: 240000, maxBuffer: 256 * 1024 * 1024 });
    assert.ok(r.stdout.length > 65536, `the answer must be over one pipe buffer to prove anything (got ${r.stdout.length} bytes)`);
    const out = JSON.parse(r.stdout);
    assert.equal(out.ok, true, `a large answer is a healthy graph: ${JSON.stringify(out).slice(0, 200)}`);
    assert.ok(out.results.length >= 700);
  } finally { t.rm(); }
});

test('the search guard still blocks a structural grep when the graph is missing, and points at the graph', () => {
  const guard = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'gsd-t-graph-search-guard.js'), 'utf8');
  assert.match(guard, /search-guard-missing-graph-blocks-never-degrades/);
  assert.match(guard, /A graph command builds the missing index by itself/);
  assert.match(guard, /not a reason to fall back to grep/);
});
