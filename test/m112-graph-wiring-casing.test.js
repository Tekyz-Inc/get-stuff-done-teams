'use strict';

/**
 * M112 — the code graph never reached a single scanning agent for six weeks.
 *
 * `graphWiringMode` was set to "WIRED" and tested with `=== "wired"`. Case
 * sensitive, so never true: the structural slice (dead-code candidates, dangling
 * edges, clusters) was computed on every run and then discarded, unused, from
 * 2026-06-30 to 2026-08-11.
 *
 * This is the SECOND time the same variable broke this way: the producer was
 * uppercased to satisfy a rollup comparing `=== "WIRED"`, which broke the scan's
 * consumer. Matching casing to casing moves the bug; comparing without case ends
 * it, and is the house rule for this kind of value anyway.
 *
 * 2026-12-09: the scan no longer has a wiring mode — reviewers query the graph
 * themselves and the scan writes no wiring line — so the scan half of these
 * tests is gone. The rollup still reads wiring lines (from `gsd-t graph
 * wiring-log` and from older ledgers), and it must keep comparing without case.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const REPO = path.join(__dirname, '..');
const ROLLUP = fs.readFileSync(path.join(REPO, 'bin', 'gsd-t-graph-metrics-rollup.cjs'), 'utf8');

test('M112: no reader of the wiring mode compares case-sensitively', () => {
  // Every exact-match comparison of this value is a future outage.
  const offenders = [];
  const re = /mode\s*===\s*"(WIRED|wired|fallback-announced|disabled)"/g;
  let m;
  while ((m = re.exec(ROLLUP)) !== null) offenders.push(`rollup: === "${m[1]}"`);
  assert.deepEqual(offenders, [],
    'matching one casing to another is what broke this twice — compare without case');
});

test('M112: the rollup compares the wiring mode without case', () => {
  assert.match(ROLLUP, /String\(mode\)\.toLowerCase\(\) === "wired"/,
    'the rollup that started it');
});
