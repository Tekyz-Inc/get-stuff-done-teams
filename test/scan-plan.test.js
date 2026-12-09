'use strict';

/**
 * gsd-t scan-plan — the scan's setup, done by a program.
 *
 * [RULE] scan-setup-is-deterministic
 * [RULE] every-file-exactly-one-slice
 * [RULE] graph-failure-halts-never-greps
 * [RULE] every-halt-names-its-remedy
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const sp = require('../bin/gsd-t-scan-plan.cjs');
const CLI = path.join(__dirname, '..', 'bin', 'gsd-t-scan-plan.cjs');
const ROOT = path.join(__dirname, '..');

function mk(files) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gsdt-scan-plan-')));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return { dir, rm: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const lines = (n) => Array.from({ length: n }, (_, i) => `const v${i} = ${i};`).join('\n') + '\n';

function run(dir, extra) {
  const r = spawnSync(process.execPath, [CLI, '--project', dir, '--no-graph'].concat(extra || []), { encoding: 'utf8' });
  return { code: r.status, out: JSON.parse(r.stdout) };
}

test('a project with no code is "nothing-to-scan", exit 0, and no plan file is written', () => {
  const t = mk({ 'README.md': '# x\n', 'docs/requirements.md': 'r\n', 'package.json': '{}' });
  try {
    const r = run(t.dir);
    assert.equal(r.code, 0);
    assert.equal(r.out.status, 'nothing-to-scan');
    assert.ok(!fs.existsSync(path.join(t.dir, sp.PLAN_REL)), 'nothing to scan writes no plan');
  } finally { t.rm(); }
});

test('a small project is one slice holding every code file', () => {
  const t = mk({ 'src/a.js': lines(10), 'src/b.js': lines(20), 'lib/c.py': lines(5), 'README.md': '# x\n' });
  try {
    const r = run(t.dir);
    assert.equal(r.code, 0);
    assert.equal(r.out.status, 'planned');
    assert.deepEqual(r.out.totals, { files: 3, lines: 35, slices: 1 });
    const plan = JSON.parse(fs.readFileSync(r.out.planPath, 'utf8'));
    assert.deepEqual(plan.slices[0].files, ['lib/c.py', 'src/a.js', 'src/b.js']);
  } finally { t.rm(); }
});

test('every code file lands in exactly one slice, and no slice is over the budget', () => {
  const files = {};
  for (const d of ['api', 'web', 'jobs', 'shared']) for (let i = 0; i < 6; i++) files[`src/${d}/f${i}.js`] = lines(40 + i);
  files['src/index.js'] = lines(12);
  files['tools/one.js'] = lines(9);
  const t = mk(files);
  try {
    const p = sp.plan(t.dir, 200, 400);
    assert.equal(p.ok, true);
    const all = p.slices.flatMap((s) => s.files);
    assert.equal(all.length, Object.keys(files).length, 'every file planned');
    assert.equal(new Set(all).size, all.length, 'no file planned twice');
    assert.deepEqual(all.slice().sort(), Object.keys(files).sort());
    assert.ok(p.slices.length > 1, 'a project over the budget is cut');
    for (const s of p.slices) assert.ok(s.lines <= 400, `slice ${s.key} is ${s.lines} lines, over the 400 budget`);
    assert.equal(new Set(p.slices.map((s) => s.key)).size, p.slices.length, 'slice keys are unique');
  } finally { t.rm(); }
});

test('the same tree gives the same cut every time', () => {
  const files = {};
  for (const d of ['a', 'b', 'c', 'd', 'e']) for (let i = 0; i < 5; i++) files[`pkg/${d}/m${i}.ts`] = lines(30 + i * 3);
  const t = mk(files);
  try {
    const one = JSON.stringify(sp.plan(t.dir, 150, 300).slices);
    const two = JSON.stringify(sp.plan(t.dir, 150, 300).slices);
    assert.equal(one, two);
  } finally { t.rm(); }
});

test('a file bigger than the budget is reviewed alone and named', () => {
  const t = mk({ 'src/huge.js': lines(900), 'src/small.js': lines(10), 'src/other.js': lines(15) });
  try {
    const p = sp.plan(t.dir, 100, 300);
    assert.deepEqual(p.soloOversizedFiles.map((f) => f.file), ['src/huge.js']);
    const alone = p.slices.find((s) => s.files.includes('src/huge.js'));
    assert.deepEqual(alone.files, ['src/huge.js'], 'the oversized file has a slice to itself');
    assert.equal(p.ok, true, 'the plan still adds up');
  } finally { t.rm(); }
});

test('binary files and design-export snapshots are named, not planned and not silently dropped', () => {
  const t = mk({ 'src/a.js': lines(10), 'figma-exports/v1/Button.tsx': lines(50) });
  try {
    fs.writeFileSync(path.join(t.dir, 'src', 'blob.dat'), Buffer.from([1, 2, 0, 3, 4]));
    const p = sp.plan(t.dir, 100, 300);
    assert.deepEqual(p.skippedBinary, ['src/blob.dat']);
    assert.deepEqual(p.skippedSnapshots, ['figma-exports']);
    assert.deepEqual(p.slices.flatMap((s) => s.files), ['src/a.js']);
  } finally { t.rm(); }
});

test("GSD-T's own copied tools in a project's bin/ are not the project's code", () => {
  const t = mk({ 'src/app.js': lines(10), 'bin/gsd-t-graph-index.cjs': lines(500), 'bin/deploy.js': lines(7), '.gsd-t/progress.md': '# p\n' });
  try {
    const p = sp.plan(t.dir, 100, 300);
    assert.deepEqual(p.slices.flatMap((s) => s.files).sort(), ['bin/deploy.js', 'src/app.js']);
  } finally { t.rm(); }
});

test('bad input is refused with exit 64 and a reason', () => {
  const t = mk({ 'src/a.js': lines(3) });
  try {
    assert.equal(run(t.dir, ['--max', '10', '--min', '20']).code, 64);
    assert.equal(run(t.dir, ['--bogus']).code, 64);
    const missing = spawnSync(process.execPath, [CLI, '--project', path.join(t.dir, 'nope'), '--no-graph'], { encoding: 'utf8' });
    assert.equal(missing.status, 64);
    assert.match(JSON.parse(missing.stdout).reason, /not found/);
  } finally { t.rm(); }
});

test('a graph that cannot be built stops the plan: exit 3, graph-unavailable, a remedy, and no plan file', () => {
  const t = mk({ 'src/a.js': lines(5) });
  try {
    execFileSync('git', ['init', '-q'], { cwd: t.dir });
    // The store folder is a FILE, so the index build cannot create its database.
    fs.mkdirSync(path.join(t.dir, '.gsd-t'), { recursive: true });
    fs.writeFileSync(path.join(t.dir, '.gsd-t', 'graphDB'), 'not a directory\n');
    const r = spawnSync(process.execPath, [CLI, '--project', t.dir], { encoding: 'utf8' });
    assert.equal(r.status, 3);
    const out = JSON.parse(r.stdout);
    assert.equal(out.status, 'graph-unavailable');
    assert.match(out.remedy, /gsd-t graph status/);
    assert.match(out.remedy, /does not continue without the graph/);
    assert.ok(!fs.existsSync(path.join(t.dir, '.gsd-t', 'scan', 'plan.json')), 'no plan is written without the graph');
  } finally { t.rm(); }
});

test('each slice reports how much of it is test code, so the lead can choose a cheaper model for it', () => {
  const t = mk({ 'src/pay.js': lines(40), 'test/pay.test.js': lines(30), 'test/fixtures/a.js': lines(10), 'src/util.spec.ts': lines(5) });
  try {
    const p = sp.plan(t.dir, 1000, 2000);
    assert.equal(p.slices.length, 1);
    assert.equal(p.slices[0].lines, 85);
    assert.equal(p.slices[0].testLines, 45, 'test/, fixtures/ and *.spec.* count as test code');
    assert.equal(sp.isTestFile('src/contest/winner.js'), false, 'a folder that merely contains the word is not test code');
    const r = run(t.dir);
    assert.equal(r.out.slices[0].testLines, 45, 'the printed summary carries it too');
  } finally { t.rm(); }
});

test('the planner has no model and no grep in it', () => {
  const src = fs.readFileSync(CLI, 'utf8');
  assert.ok(!/\bagent\s*\(/.test(src), 'no agent call');
  assert.ok(!/['"`]grep['"`]|\brg\b/.test(src), 'no grep');
});

test('the scan workflow hard-codes no model, runs no command relay, and writes no documents', () => {
  const wf = fs.readFileSync(path.join(ROOT, 'templates', 'workflows', 'gsd-t-scan.workflow.js'), 'utf8');
  assert.ok(!/model:\s*["'`]/.test(wf), 'no agent call names a model in the script; a slice with none named runs on the session model');
  assert.match(wf, /withModel\(\{ label: `review:\$\{s\.key\}`[^)]*\}, s\.model\)/, 'a reviewer runs on the model the lead chose for its slice');
  assert.match(wf, /names model/, 'an unknown model name is refused, never silently replaced');
  assert.ok(!/withModel\([^)]*merge:register/.test(wf), 'the merge always runs on the session model');
  const agents = (wf.match(/\bagent\s*\(/g) || []).length;
  assert.equal(agents, 3, 'three agent call sites: a slice reviewer, the doc-drift reviewer, the merge');
  assert.ok(!/docs\/architecture\.md|docs\/workflows\.md|techdebt_in_plain_english|share\//.test(wf), 'no living docs, plain-English companion or share copies are written');
  assert.match(wf, /reason: "slices-failed"/, 'a reviewer that returns nothing stops the scan');
  assert.match(wf, /filesNotRead/, 'coverage counts files, and names the ones not read');
});

test('the scan command plans with the program first and never falls back to grep', () => {
  const cmd = fs.readFileSync(path.join(ROOT, 'commands', 'gsd-t-scan.md'), 'utf8');
  assert.ok(cmd.indexOf('gsd-t scan-plan') < cmd.indexOf('gsd-t workflow-path scan'), 'plan before the Workflow');
  assert.match(cmd, /graph-unavailable/);
  assert.match(cmd, /nothing here falls back to grep/);
  assert.match(cmd, /Choose the model for each slice/, 'the lead chooses the model per slice');
  assert.match(cmd, /When in doubt, leave `model` out/, 'and the safe default is the session model');
});
