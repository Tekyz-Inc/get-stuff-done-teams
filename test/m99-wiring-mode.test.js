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
 *   - The scan has no grep fallback: an unavailable graph halts it (2026-12-08)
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
    // debug records a fallback-announced line through `wiring-log --auto`; scan has no
    // fallback at all — an unavailable graph halts it (see the halt test below).
    if (wf.name !== "scan") {
      assert.ok(
        content.includes("fallback-announced"),
        `${wf.name} references fallback-announced mode [RULE] wiring-mode-three-states`
      );
    }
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

test("scan workflow: no grep fallback — an unavailable graph halts the scan", () => {
  const scanPath = path.join(ROOT, "templates", "workflows", "gsd-t-scan.workflow.js");
  const content = fs.readFileSync(scanPath, "utf8");
  assert.ok(!content.includes("fallback-announced"), "scan no longer has a fallback-announced mode [RULE] broken-graph-halts-never-greps");
  assert.ok(!content.includes("GRAPH-FALLBACK"), "scan no longer announces a grep fallback");
  const halts = content.split('return { status: "failed", reason: "graph-unavailable"').length - 1;
  assert.equal(halts, 2, "both unavailable-graph branches (status not ok after the build; all three slice queries unavailable) return failed");
});

test("scan workflow: an absent index is built before the scan halts on it", () => {
  const scanPath = path.join(ROOT, "templates", "workflows", "gsd-t-scan.workflow.js");
  const content = fs.readFileSync(scanPath, "utf8");
  const build = content.indexOf("await runCliBuild()");
  const halt = content.indexOf('return { status: "failed", reason: "graph-unavailable"');
  assert.ok(build !== -1 && halt !== -1 && build < halt, "the build attempt comes before the halt [RULE] scan-builds-index-when-absent");
});

test("scan workflow: the global graph call uses `graph query`, which prints the JSON envelope", () => {
  // `gsd-t graph status` prints text for people and `gsd-t graph dead-code` does not exist, so a
  // project without its own bin copy never reported graph-absent and the index was never built.
  const scanPath = path.join(ROOT, "templates", "workflows", "gsd-t-scan.workflow.js");
  const content = fs.readFileSync(scanPath, "utf8");
  assert.ok(content.includes("gsd-t graph query ${verb}${targetArg}"), "global branch of runCli calls `gsd-t graph query <verb>`");
  assert.ok(!content.includes("gsd-t graph ${verb}${targetArg}"), "the text-printing form is gone");
});

test("scan workflow: the classifier gets the reason's leading token, not the relay agent's sentence", () => {
  // A relay agent returned "graph-absent: the global `gsd-t graph query status` returned…" and the
  // classifier, handed the whole sentence, called an un-indexed project BROKEN — no build ran.
  const scanPath = path.join(ROOT, "templates", "workflows", "gsd-t-scan.workflow.js");
  const content = fs.readFileSync(scanPath, "utf8");
  const start = content.indexOf("function reasonToken(reason)");
  assert.ok(start !== -1, "reasonToken is defined");
  const body = content.slice(start, content.indexOf("\n}\n", start) + 3);
  const reasonToken = new Function(`${body}; return reasonToken;`)();
  assert.equal(reasonToken('graph-absent: the global `gsd-t graph query status` returned {"ok": false}'), "graph-absent");
  assert.equal(reasonToken("graph-absent"), "graph-absent");
  assert.equal(reasonToken("  graph-broken — db locked"), "graph-broken");
  assert.equal(reasonToken(undefined), "");
  assert.ok(content.includes("const reason = reasonToken(rawReason);"), "classifyGraphFailure normalises before building the command");
});

test("scan workflow: every graph command carries its own cd into the project", () => {
  // "Use cwd …" was advice: a relay agent ran the dead-code query in the session's folder and the
  // finders were handed another project's candidates.
  const scanPath = path.join(ROOT, "templates", "workflows", "gsd-t-scan.workflow.js");
  const content = fs.readFileSync(scanPath, "utf8");
  for (const cmd of [
    "${_cdProject}node bin/gsd-t-graph-query-cli.cjs ${verb}${targetArg}",
    "${_cdProject}gsd-t graph query ${verb}${targetArg}",
    "${_cdProject}node bin/gsd-t.js graph index",
    "${_cdProject}gsd-t graph index",
    "${_cdProject}gsd-t graph-availability classify",
  ]) assert.ok(content.includes(cmd), `command is built with the cd prefix: ${cmd}`);
  assert.ok(!content.includes("`gsd-t graph query ${verb}"), "no graph query without the cd prefix");
});

test("scan workflow: both remaining wiring modes are handled — disabled, wired", () => {
  const scanPath = path.join(ROOT, "templates", "workflows", "gsd-t-scan.workflow.js");
  const content = fs.readFileSync(scanPath, "utf8");
  assert.ok(content.includes('"disabled"'), 'scan handles disabled mode [RULE] wiring-mode-three-states');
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

