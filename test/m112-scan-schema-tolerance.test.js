'use strict';

/**
 * M112 — a scan finding must not be thrown away over its FORM, and a scan that
 * lost areas must STOP.
 *
 * HiloAviation, 2026-08-10: 2 of 228 slices failed a deep scan. The agent had
 * found real problems — its own log shows one call carrying findings and the
 * next carrying an empty array, the shape of an agent giving up and submitting
 * nothing to satisfy the schema. Both were refused, five times, and 179.6k
 * tokens of work was discarded. The report then read 226 of 228 with no sign
 * that two of the densest areas had vanished.
 *
 * One rule did the first part without checking whether a finding is TRUE:
 * `additionalProperties: false` — a finder adding `evidence` lost the entire
 * call, not the extra field.
 *
 * 2026-12-09: the scan was rebuilt (one reviewer per slice, one merge). The
 * retry ladder, the sweep, the verify pass, the probe's slicing axis and the
 * line-budget call left the workflow — the cut is `gsd-t scan-plan`'s now — and
 * their tests left with them. What still holds is asserted here against the
 * new script: extra detail is tolerated, the required fields are required, the
 * severities are four plain words, and an unread slice stops the scan before
 * the register is written.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WORKFLOW = path.join(__dirname, '..', 'templates', 'workflows', 'gsd-t-scan.workflow.js');
const src = fs.readFileSync(WORKFLOW, 'utf8');

// The workflow runs in a sandbox with no module system, so its schemas are read
// out of the source rather than imported.
function schemaBlock(name) {
  const start = src.indexOf(`const ${name} = {`);
  assert.ok(start > 0, `${name} not found`);
  const end = src.indexOf('\n};', start);
  return src.slice(start, end);
}

test('M112: a finding may carry extra detail without losing the whole call', () => {
  assert.ok(!/additionalProperties: false/.test(schemaBlock('FINDINGS_SCHEMA')),
    'a reviewer adding evidence must not be refused wholesale');
  assert.ok(!/additionalProperties: false/.test(schemaBlock('MERGE_SCHEMA')),
    'extra context must not cost the merge result either');
});

test('M112: what a finding must contain is required', () => {
  const findings = schemaBlock('FINDINGS_SCHEMA');
  assert.match(findings, /required: \["title", "severity", "category", "file", "line", "howItBreaks", "fix"\]/,
    'a finding names what is wrong, how bad, where, how it breaks and the fix');
  assert.match(findings, /required: \["slice", "filesRead", "filesNotRead", "findings"\]/,
    'and a reviewer accounts for the files it read and the ones it did not');
});

test('the severities are the four words critical, high, medium, low', () => {
  const m = src.match(/const SEVERITIES = (\[[^\]]*\]);/);
  assert.ok(m, 'the severity list is defined once');
  assert.deepEqual(JSON.parse(m[1]), ['critical', 'high', 'medium', 'low']);
  assert.match(schemaBlock('FINDINGS_SCHEMA'), /severity: \{ type: "string", enum: SEVERITIES \}/,
    'a finding takes its severity from that one list');
  assert.match(schemaBlock('MERGE_SCHEMA'), /required: \["critical", "high", "medium", "low", "total"\]/,
    'and the register counts the same four');
});

// ── A scan that lost areas must STOP (M112) ─────────────────────────────────
//
// On HiloAviation the two lost areas were repositories and data-access: the
// areas with the most to find. A report that under-counts the debt while
// looking finished is worse than no report.

test('M112: an unread slice stops the scan before the register is written', () => {
  const haltAt = src.indexOf('reason: "slices-failed"');
  const mergeAt = src.indexOf('phase("Merge")');
  assert.ok(haltAt > 0, 'the halt must exist');
  assert.ok(mergeAt > 0, 'the Merge phase must exist');
  assert.ok(haltAt < mergeAt, 'it must stop before the merge writes anything');
});

test('M112: the halt names every slice that was missed, and is a failure', () => {
  const halt = src.slice(src.indexOf('if (failed.length > 0)'), src.indexOf('const sliceResults'));
  assert.match(halt, /status: "failed", reason: "slices-failed", failedSlices: failed/,
    'a halted scan is not a successful scan, and it lists the slices by key');
  assert.match(halt, /no register written/, 'and it says the register was not written');
  assert.ok(!/allowPartial/.test(src), 'there is no switch that continues on a partial review');
});
