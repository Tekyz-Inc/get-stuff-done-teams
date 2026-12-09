"use strict";

// M70 — every workflow-backed command file must carry an imperative "invoke the
// Workflow tool, do not hand-drive" guard. Origin: a brand-new session running a
// scan read the v4.0.16 command file and STILL hand-drove the 18-slice fan-out
// (skipping the deterministic synthesis/document/render stages) because the prose
// described the workflow's internals and read like a to-do list. The guard states,
// at the top, that the command's job is to call the Workflow tool and why a
// hand-driven run is incomplete; this test keeps it from regressing. (2026-12-08:
// the scan guard was rewritten as one plain paragraph with its reason, so the test
// checks what the guard says, not a ⛔ marker or capital letters. 2026-12-09: the
// scan was rebuilt on a planner program + a two-phase Workflow; the guard now reads
// "Don't run the review by hand".)

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const CMD_DIR = path.resolve(__dirname, "..", "commands");

// Commands whose body invokes the Workflow tool (must carry the guard).
const WORKFLOW_COMMANDS = ["scan"];

// /gsd-t-debug is the opposite case: a plain command the session follows itself.
// It must not send the session looking for a Workflow that no longer ships.
test("gsd-t-debug.md is a plain command: no Workflow call, no workflow-path lookup", () => {
  const body = fs.readFileSync(path.join(CMD_DIR, "gsd-t-debug.md"), "utf8");
  assert.doesNotMatch(body, /workflow-path/, "does not resolve a workflow path");
  assert.doesNotMatch(body, /scriptPath|Workflow\(|`Workflow` tool|Workflow tool/, "does not call the Workflow tool");
  assert.equal(body.trimEnd().split("\n").pop(), "$ARGUMENTS", "the symptom arrives in $ARGUMENTS on the last line");
});

for (const c of WORKFLOW_COMMANDS) {
  test(`gsd-t-${c}.md carries the do-not-hand-drive Workflow guard`, () => {
    const fp = path.join(CMD_DIR, `gsd-t-${c}.md`);
    const body = fs.readFileSync(fp, "utf8");
    // The guard must appear in the first ~30 lines (top of file), not buried after
    // the prose where an agent has already started improvising.
    const head = body.split("\n").slice(0, 30).join("\n");
    assert.match(head, /\bWorkflow\b/, `gsd-t-${c}.md must name the Workflow near the top`);
    assert.match(body, /`Workflow` tool|Workflow tool/, `gsd-t-${c}.md must tell the session to call the Workflow tool`);
    assert.match(
      head,
      /do not hand-drive|do NOT .*hand-driv|Don't run the (scan|stages|review) by hand/i,
      `gsd-t-${c}.md guard must forbid hand-driving and direct to the Workflow tool`
    );
  });
}

// The scan command (the proven failure case) must say why a hand-run review is not a
// scan, and must leave the sizing and the cut to the planner program, not the session.
// (2026-12-09: the scan was rebuilt — `gsd-t scan-plan` cuts the code, so the guard no
// longer lists a volume probe or synthesis stages; it names the plan a hand-run lacks.)
test("gsd-t-scan.md guard says what a hand-run review lacks and leaves the cut to the planner", () => {
  const body = fs.readFileSync(path.join(CMD_DIR, "gsd-t-scan.md"), "utf8");
  const head = body.split("\n").slice(0, 30).join("\n");
  assert.match(head, /a hand-run scan has no plan to check its coverage against/, "says what a hand-run review leaves out");
  assert.match(head, /A model does not size the code or choose the cut/, "the session does not slice the code itself");
  const plan = body.indexOf("gsd-t scan-plan");
  const workflow = body.indexOf("gsd-t workflow-path scan");
  assert.ok(plan !== -1 && workflow !== -1 && plan < workflow, "the planner runs before the Workflow is called");
});
