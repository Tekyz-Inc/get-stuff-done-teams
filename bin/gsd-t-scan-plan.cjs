#!/usr/bin/env node
'use strict';

/**
 * gsd-t-scan-plan.cjs — everything a scan decides before a reviewer reads a line,
 * done by a program: is there code, is the graph usable, and how is the code cut.
 *
 * [RULE] scan-setup-is-deterministic      no model sizes the code or proposes the cut
 * [RULE] every-file-exactly-one-slice     the plan's files add up to the code list, once each
 * [RULE] graph-failure-halts-never-greps  a missing or broken index is rebuilt once; still unusable stops the scan
 * [RULE] every-halt-names-its-remedy
 *
 * WHY: the scan used to ask a model to measure the project and propose slices, then
 * relayed every command through small helper agents. The same project cut twice gave
 * two different cuts, and a helper that reworded one command result ("graph-absent:
 * <a sentence>") or ran it in the wrong folder silently changed what the scan read.
 * Counting files and packing folders needs no judgment, so no model does it.
 *
 * The cut follows the folder tree: a folder that fits the line budget is one slice;
 * a folder that does not is cut into its sub-folders; small neighbours are packed
 * together up to the budget. The same tree always gives the same slices.
 *
 * Usage:
 *   node gsd-t-scan-plan.cjs [--project <dir>] [--min N] [--max N]
 *
 * Prints one JSON object and writes the full plan (with every file path) to
 * <project>/.gsd-t/scan/plan.json. Reviewers read their file list from that file.
 *
 * Exit codes:
 *   0   status "planned" or "nothing-to-scan"
 *   3   status "graph-unavailable" — the graph is still unusable after one rebuild, or the rebuild failed
 *   2   the plan did not add up (a bug here, never a reason to scan anyway)
 *   64  bad input
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const budget = require('./gsd-t-slice-budget.cjs');
const { classifyGraphFailure } = require('./gsd-t-graph-availability.cjs');

const EXIT_OK = 0;
const EXIT_MISMATCH = 2;
const EXIT_GRAPH = 3;
const EXIT_BAD_INPUT = 64;
const PLAN_REL = path.join('.gsd-t', 'scan', 'plan.json');
const GRAPH_TIMEOUT_MS = 30 * 60 * 1000;

/** A file with a NUL byte in its first 8 KB is not something a reviewer reads. */
function isBinary(abs) {
  const fd = fs.openSync(abs, 'r');
  try {
    const buf = Buffer.alloc(8192);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
    return false;
  } finally {
    fs.closeSync(fd);
  }
}

/** Every code file with its line count; binaries and design-export snapshots are named, not counted. */
function measure(projectDir) {
  const files = [];
  const skippedBinary = [];
  const skippedSnapshots = new Set();
  for (const rel of budget.listCodeFiles(projectDir)) {
    const snapshotDir = rel.split('/').slice(0, -1).find((seg) => budget.isSnapshotExportDir(seg));
    if (snapshotDir) {
      skippedSnapshots.add(rel.slice(0, rel.indexOf(snapshotDir) + snapshotDir.length));
      continue;
    }
    const abs = path.join(projectDir, rel);
    if (isBinary(abs)) { skippedBinary.push(rel); continue; }
    files.push({ file: rel, lines: budget.countLines(abs) });
  }
  return { files, skippedBinary, skippedSnapshots: Array.from(skippedSnapshots).sort() };
}

function newDir(name, dirPath) {
  return { name, path: dirPath, files: [], dirs: new Map(), lines: 0 };
}

/** Folder tree with line totals. */
function buildTree(files) {
  const root = newDir('', '');
  for (const f of files) {
    const parts = f.file.split('/');
    let node = root;
    node.lines += f.lines;
    for (let i = 0; i < parts.length - 1; i++) {
      const name = parts[i];
      if (!node.dirs.has(name)) node.dirs.set(name, newDir(name, node.path === '' ? name : `${node.path}/${name}`));
      node = node.dirs.get(name);
      node.lines += f.lines;
    }
    node.files.push(f);
  }
  return root;
}

function allFiles(node, out) {
  for (const f of node.files) out.push(f);
  for (const name of Array.from(node.dirs.keys()).sort()) allFiles(node.dirs.get(name), out);
  return out;
}

/** Pack a flat file list into groups no larger than max, largest file first. A file over max stands alone. */
function packFiles(label, files, max, solo) {
  const sorted = files.slice().sort((a, b) => (b.lines !== a.lines ? b.lines - a.lines : (a.file < b.file ? -1 : 1)));
  const groups = [];
  let cur = [];
  let curLines = 0;
  for (const f of sorted) {
    if (f.lines > max) {
      solo.push({ file: f.file, lines: f.lines });
      groups.push({ label, files: [f], lines: f.lines });
      continue;
    }
    if (curLines + f.lines > max && cur.length > 0) {
      groups.push({ label, files: cur, lines: curLines });
      cur = [];
      curLines = 0;
    }
    cur.push(f);
    curLines += f.lines;
  }
  if (cur.length > 0) groups.push({ label, files: cur, lines: curLines });
  return groups;
}

/**
 * Cut a folder into groups. One that fits is a single group. One that does not is
 * cut into its sub-folders (each cut the same way) plus its own loose files; the
 * resulting neighbours are then packed together, in path order, up to the budget.
 */
function cut(node, min, max, solo) {
  if (node.lines <= max) {
    const files = allFiles(node, []);
    if (files.length === 0) return [];
    return [{ label: node.path === '' ? '_root' : node.path, files, lines: node.lines }];
  }
  const pieces = [];
  if (node.files.length > 0) {
    const loose = node.files.reduce((s, f) => s + f.lines, 0);
    const label = node.path === '' ? '_root_files' : `${node.path}/_files`;
    if (loose <= max) pieces.push({ label, files: node.files.slice(), lines: loose });
    else pieces.push(...packFiles(label, node.files, max, solo));
  }
  for (const name of Array.from(node.dirs.keys()).sort()) pieces.push(...cut(node.dirs.get(name), min, max, solo));

  // Pack small neighbours. A group already at or over min is left as it is.
  const packed = [];
  for (const p of pieces) {
    const last = packed.length > 0 ? packed[packed.length - 1] : null;
    if (last !== null && last.lines < min && p.lines < min && last.lines + p.lines <= max) {
      last.files = last.files.concat(p.files);
      last.lines += p.lines;
      last.labels.push(p.label);
    } else {
      packed.push({ labels: [p.label], files: p.files, lines: p.lines });
    }
  }
  return packed.map((g) => ({
    label: g.labels.length > 1 ? `${g.labels[0]}+${g.labels.length - 1}` : g.labels[0],
    files: g.files,
    lines: g.lines,
  }));
}

// Test code, fixtures and mocks: a defect there is rarely worse than low, so the lead session
// may give a slice that is almost all of it to a cheaper model. The planner only counts; it does
// not choose the model.
const TEST_PATH = /(^|\/)(tests?|__tests__|e2e|specs?|fixtures|__fixtures__|__mocks__|mocks)\//i;
const TEST_FILE = /\.(test|spec)\.[a-z0-9]+$/i;
function isTestFile(rel) {
  return TEST_PATH.test(rel) || TEST_FILE.test(rel);
}

function keyFrom(label, taken) {
  const cleaned = label.toLowerCase().replace(/[^a-z0-9._+/-]+/g, '-').replace(/^-+|-+$/g, '');
  const base = cleaned.length > 0 ? cleaned : 'slice';
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}#${n}`;
  taken.add(key);
  return key;
}

function plan(projectDir, min, max) {
  const measured = measure(projectDir);
  const solo = [];
  const groups = cut(buildTree(measured.files), min, max, solo);
  const taken = new Set();
  const slices = groups.map((g) => ({
    key: keyFrom(g.label, taken),
    files: g.files.map((f) => f.file).sort(),
    lines: g.lines,
    testLines: g.files.reduce((s, f) => s + (isTestFile(f.file) ? f.lines : 0), 0),
  }));

  // The arithmetic is checked before anything is read: every measured file, once.
  const planned = slices.reduce((s, sl) => s + sl.files.length, 0);
  const distinct = new Set(slices.flatMap((sl) => sl.files)).size;
  const mismatch = planned !== measured.files.length || distinct !== planned;

  return {
    ok: !mismatch,
    mismatch: mismatch ? { measuredFiles: measured.files.length, plannedFiles: planned, distinctFiles: distinct } : null,
    budget: { min, max, provisional: true },
    totals: { files: measured.files.length, lines: measured.files.reduce((s, f) => s + f.lines, 0), slices: slices.length },
    soloOversizedFiles: solo.sort((a, b) => b.lines - a.lines),
    skippedBinary: measured.skippedBinary,
    skippedSnapshots: measured.skippedSnapshots,
    slices,
  };
}

// ─── The graph: usable, or built once, or the scan stops ────────────────────

/** What a finished child process said, for an error message. */
function said(r) {
  const parts = [];
  if (typeof r.stderr === 'string' && r.stderr.trim() !== '') parts.push(r.stderr.trim());
  if (typeof r.stdout === 'string' && r.stdout.trim() !== '') parts.push(r.stdout.trim());
  if (r.error) parts.push(String(r.error.message));
  return parts.join(' | ').slice(-400);
}

function graphStatus(projectDir) {
  const cli = path.join(__dirname, 'gsd-t-graph-query-cli.cjs');
  const r = spawnSync(process.execPath, [cli, 'status'], { cwd: projectDir, encoding: 'utf8', timeout: GRAPH_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
  const out = typeof r.stdout === 'string' ? r.stdout.trim() : '';
  if (out.charAt(0) !== '{') return { ok: false, reason: 'non-json-output', detail: said(r) };
  let env;
  try {
    env = JSON.parse(out);
  } catch (e) {
    return { ok: false, reason: 'non-json-output', detail: `${e.message} | ${said(r)}` };
  }
  if (env.ok === true) return { ok: true };
  if (typeof env.reason !== 'string') return { ok: false, reason: 'non-json-output', detail: said(r) };
  return { ok: false, reason: env.reason, detail: typeof env.detail === 'string' ? env.detail : '' };
}

function ensureGraph(projectDir) {
  const first = graphStatus(projectDir);
  if (first.ok) return { ok: true, built: false };
  // Missing or broken, the answer is the same: rebuild the index once, then ask again.
  // Stopping on "broken" without trying left a graph broken until someone noticed.

  const b = spawnSync(process.execPath, [path.join(__dirname, 'gsd-t.js'), 'graph', 'index'], { cwd: projectDir, encoding: 'utf8', timeout: GRAPH_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
  if (b.status !== 0) return { ok: false, graphState: 'BROKEN', reason: 'index-build-failed', detail: said(b) };

  const second = graphStatus(projectDir);
  if (second.ok) return { ok: true, built: true };
  return { ok: false, graphState: classifyGraphFailure(second.reason, second.detail).state, reason: second.reason, detail: second.detail };
}

function parseArgs(argv) {
  const args = { project: process.cwd(), min: budget.DEFAULT_MIN, max: budget.DEFAULT_MAX, noGraph: false, unknown: null };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--project') args.project = argv[++i];
    else if (a === '--min') args.min = parseInt(argv[++i], 10);
    else if (a === '--max') args.max = parseInt(argv[++i], 10);
    else if (a === '--no-graph') args.noGraph = true; // tests of the cut alone
    else args.unknown = a;
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv);
  const emit = (obj, code) => { process.stdout.write(JSON.stringify(obj, null, 2) + '\n'); process.exit(code); };
  const bad = (reason) => emit({ ok: false, status: 'bad-input', reason }, EXIT_BAD_INPUT);

  if (args.unknown !== null) bad(`unknown argument: ${args.unknown}`);
  if (typeof args.project !== 'string') bad('--project needs a directory');
  const projectDir = path.resolve(args.project);
  if (!fs.existsSync(projectDir)) bad(`project directory not found: ${projectDir}`);
  if (!Number.isFinite(args.min)) bad(`--min must be a number, got ${args.min}`);
  if (!Number.isFinite(args.max)) bad(`--max must be a number, got ${args.max}`);
  if (args.min <= 0) bad(`--min must be above zero, got ${args.min}`);
  if (args.max <= args.min) bad(`--max (${args.max}) must be above --min (${args.min})`);

  const code = budget.hasCode(projectDir);
  if (!code.hasCode) {
    emit({ ok: true, status: 'nothing-to-scan', projectDir, reason: 'the project has no code yet (only documents, config and GSD-T\'s own files)' }, EXIT_OK);
  }

  let graphBuilt = false;
  if (!args.noGraph) {
    const graph = ensureGraph(projectDir);
    if (!graph.ok) {
      emit({
        ok: false, status: 'graph-unavailable', projectDir,
        graphState: graph.graphState, reason: graph.reason, detail: graph.detail,
        remedy: 'run `gsd-t graph status` in the project, fix what it reports, then run the scan again. The scan does not continue without the graph.',
      }, EXIT_GRAPH);
    }
    graphBuilt = graph.built;
  }

  const p = plan(projectDir, args.min, args.max);
  if (!p.ok) {
    emit({ ok: false, status: 'plan-mismatch', projectDir, mismatch: p.mismatch, remedy: 'this is a bug in gsd-t-scan-plan.cjs — report it; do not scan from this plan' }, EXIT_MISMATCH);
  }

  const planPath = path.join(projectDir, PLAN_REL);
  fs.mkdirSync(path.dirname(planPath), { recursive: true });
  fs.writeFileSync(planPath, JSON.stringify({ projectDir, budget: p.budget, totals: p.totals, slices: p.slices }, null, 2) + '\n');

  emit({
    ok: true, status: 'planned', projectDir, planPath,
    graph: { checked: !args.noGraph, built: graphBuilt },
    budget: p.budget, totals: p.totals,
    soloOversizedFiles: p.soloOversizedFiles,
    skippedBinary: p.skippedBinary,
    skippedSnapshots: p.skippedSnapshots,
    slices: p.slices.map((s) => ({ key: s.key, files: s.files.length, lines: s.lines, testLines: s.testLines })),
  }, EXIT_OK);
}

if (require.main === module) main();

module.exports = { plan, cut, buildTree, packFiles, measure, ensureGraph, isBinary, isTestFile, PLAN_REL };
