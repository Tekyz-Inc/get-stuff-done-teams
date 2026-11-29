"use strict";

/**
 * M99-D2-T3 + T4 + T5 — per-consumer wiring-mode persistence + scan report header stamp
 *
 * Proves:
 *   - Each consumer (v6: scan/debug) has a
 *     `persistWiringMode` async function defined in its workflow script
 *   - Each workflow script emits exactly one `kind:'wiring'` ledger line call
 *     (structural: the function is defined and the correct consumer label is embedded)
 *   - The scan workflow stamps `graphWiringMode` into its report header string
 *   - A `fallback-announced` mode is visible in the scan header (the NiceNote north-star)
 *
 * (The grep-intercept and read-intercept hooks these tests once also covered
 * were retired on 2026-11-28.)
 *
 * [RULE] wiring-mode-three-states
 * [RULE] consumer-label-from-context-not-setenv
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");

// ─── T3: each consumer workflow defines persistWiringMode ─────────────────────

const WORKFLOWS = [
  { name: "scan",      file: "gsd-t-scan.workflow.js",      consumerLabel: '"scan"' },
  { name: "debug",     file: "gsd-t-debug.workflow.js",     consumerLabel: '"debug"' },
];

for (const wf of WORKFLOWS) {
  test(`workflow ${wf.name}: defines async function persistWiringMode`, () => {
    const wfPath = path.join(ROOT, "templates", "workflows", wf.file);
    assert.ok(fs.existsSync(wfPath), `workflow file exists: ${wfPath}`);
    const content = fs.readFileSync(wfPath, "utf8");
    assert.ok(
      content.includes("async function persistWiringMode"),
      `${wf.name} defines async function persistWiringMode [RULE] wiring-mode-three-states`
    );
  });

  test(`workflow ${wf.name}: embeds correct consumer label '${wf.consumerLabel}'`, () => {
    const wfPath = path.join(ROOT, "templates", "workflows", wf.file);
    const content = fs.readFileSync(wfPath, "utf8");
    assert.ok(
      content.includes(`consumer = ${wf.consumerLabel}`),
      `${wf.name} embeds consumer label ${wf.consumerLabel} [RULE] consumer-label-from-context-not-setenv`
    );
  });

  test(`workflow ${wf.name}: calls await persistWiringMode`, () => {
    const wfPath = path.join(ROOT, "templates", "workflows", wf.file);
    const content = fs.readFileSync(wfPath, "utf8");
    assert.ok(
      content.includes("await persistWiringMode("),
      `${wf.name} calls await persistWiringMode(...) [RULE] wiring-mode-three-states`
    );
  });

  test(`workflow ${wf.name}: includes kind:'wiring' ledger record`, () => {
    const wfPath = path.join(ROOT, "templates", "workflows", wf.file);
    const content = fs.readFileSync(wfPath, "utf8");
    assert.ok(
      content.includes("kind:'wiring'") || content.includes('kind:"wiring"'),
      `${wf.name} includes kind:wiring ledger record [RULE] wiring-mode-three-states`
    );
  });

  test(`workflow ${wf.name}: references three-state values`, () => {
    const wfPath = path.join(ROOT, "templates", "workflows", wf.file);
    const content = fs.readFileSync(wfPath, "utf8");
    // Must reference 'WIRED' (or use it in the logic)
    assert.ok(
      content.includes("WIRED") || content.includes("wired"),
      `${wf.name} references WIRED mode [RULE] wiring-mode-three-states`
    );
    // Must reference fallback-announced
    assert.ok(
      content.includes("fallback-announced"),
      `${wf.name} references fallback-announced mode [RULE] wiring-mode-three-states`
    );
  });
}

// ─── T4: scan workflow stamps graphWiringMode into the report header ──────────

test("scan workflow: fmtChunks includes graphWiringMode stamp in header", () => {
  const scanPath = path.join(ROOT, "templates", "workflows", "gsd-t-scan.workflow.js");
  const content = fs.readFileSync(scanPath, "utf8");
  // The header builder must push a line with graphWiringMode
  assert.ok(
    content.includes("graphWiringMode") && content.includes("Graph wiring"),
    "scan fmtChunks stamps graphWiringMode into report header [RULE] wiring-mode-three-states"
  );
});

test("scan workflow: fmtChunks header includes fallback-announced description", () => {
  const scanPath = path.join(ROOT, "templates", "workflows", "gsd-t-scan.workflow.js");
  const content = fs.readFileSync(scanPath, "utf8");
  assert.ok(
    content.includes("fallback-announced") && content.includes("grep"),
    "scan header describes fallback-announced as grep-mode fallback (NiceNote north-star)"
  );
});

test("scan workflow: all three wiring modes are handled — disabled, fallback-announced, wired", () => {
  const scanPath = path.join(ROOT, "templates", "workflows", "gsd-t-scan.workflow.js");
  const content = fs.readFileSync(scanPath, "utf8");
  assert.ok(content.includes('"disabled"'), 'scan handles disabled mode [RULE] wiring-mode-three-states');
  assert.ok(content.includes('"fallback-announced"'), 'scan handles fallback-announced mode [RULE] wiring-mode-three-states');
  assert.ok(content.includes('"wired"'), 'scan handles wired mode [RULE] wiring-mode-three-states');
});

// ─── Scan wiring mode emitted from all 3 code paths (disabled/fallback/wired) ─

test("scan workflow: persistWiringMode called after graphWiringMode='disabled'", () => {
  const scanPath = path.join(ROOT, "templates", "workflows", "gsd-t-scan.workflow.js");
  const content = fs.readFileSync(scanPath, "utf8");
  // Look for the assignment `graphWiringMode = "disabled"` and then find persistWiringMode nearby
  const assignIdx = content.indexOf('graphWiringMode = "disabled"');
  assert.ok(assignIdx !== -1, 'scan has graphWiringMode = "disabled" assignment');
  const disabledBlock = content.slice(assignIdx, assignIdx + 500);
  assert.ok(
    disabledBlock.includes("persistWiringMode"),
    "scan calls persistWiringMode in the disabled branch [RULE] wiring-mode-three-states"
  );
});

test("scan workflow: persistWiringMode called after graphWiringMode='fallback-announced'", () => {
  const scanPath = path.join(ROOT, "templates", "workflows", "gsd-t-scan.workflow.js");
  const content = fs.readFileSync(scanPath, "utf8");
  const allFallbackPositions = [];
  let pos = 0;
  while ((pos = content.indexOf('"fallback-announced"', pos)) !== -1) {
    allFallbackPositions.push(pos);
    pos++;
  }
  assert.ok(allFallbackPositions.length >= 1, "fallback-announced referenced at least once");
  // After at least one fallback-announced assignment, persistWiringMode must appear
  const found = allFallbackPositions.some((p) => {
    const slice = content.slice(p, p + 600);
    return slice.includes("persistWiringMode");
  });
  assert.ok(found, "scan calls persistWiringMode after at least one fallback-announced assignment");
});
