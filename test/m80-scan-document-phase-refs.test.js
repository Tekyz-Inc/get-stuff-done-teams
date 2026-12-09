"use strict";

// M80 — guard the scan workflow against a late undeclared reference.
//
// The scan workflow crashed run wf_b2a6a9e0-9de with `ReferenceError: findingsJson
// is not defined` — AFTER all 224 finder/verify/synthesis agents ran (~46 min,
// 8.8M tokens). `findingsJson` was consumed near the very end but never declared.
// This is the same bug CLASS as the M71 `render` dangling reference: valid syntax,
// undefined only at runtime, in a stage that runs last — so it wastes the entire run.
//
// 2026-12-09: the Document phase and its `baseCtx` are gone (the scan writes no
// documents). `findingsJson` is still what the last step — the merge — consumes, so
// the narrow check stays: declared before it is used.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const WF = path.resolve(__dirname, "..", "templates", "workflows", "gsd-t-scan.workflow.js");

test("findingsJson is declared before the merge step consumes it", () => {
  const body = fs.readFileSync(WF, "utf8");
  const decl = body.search(/\bconst\s+findingsJson\s*=/);
  const use = body.indexOf("findingsJson.length");
  const merge = body.indexOf('phase("Merge")');
  assert.ok(decl !== -1, "findingsJson is never declared");
  assert.ok(use !== -1, "findingsJson is never used (test stale?)");
  assert.ok(merge !== -1, "the Merge phase exists");
  assert.ok(decl < use, "findingsJson must be declared before it is consumed");
  assert.ok(decl < merge, "and before the Merge phase that sends it to the merge agent");
});
